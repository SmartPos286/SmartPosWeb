import type {
  AccountLicense,
  AssistantExhaustedPolicy,
  AssistantLevel,
  AssistantMode,
  User,
} from '../types/models';
import { normalizeRole } from './permissions';

const USAGE_STORAGE_KEY = 'smartpos286_assistant_usage_v1';

interface UsageState {
  dateKey: string;
  turnsToday: number;
  liveMinutesToday: number;
  turnTimestampsMs: number[];
}

function getTodayKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function loadUsage(): UsageState {
  const today = getTodayKey();
  try {
    const raw = localStorage.getItem(USAGE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UsageState>;
      if (parsed.dateKey === today) {
        return {
          dateKey: today,
          turnsToday: Number(parsed.turnsToday || 0),
          liveMinutesToday: Number(parsed.liveMinutesToday || 0),
          turnTimestampsMs: Array.isArray(parsed.turnTimestampsMs)
            ? parsed.turnTimestampsMs.filter((t) => typeof t === 'number' && Date.now() - t < 60_000)
            : [],
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { dateKey: today, turnsToday: 0, liveMinutesToday: 0, turnTimestampsMs: [] };
}

function saveUsage(usage: UsageState): void {
  try {
    localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(usage));
  } catch {
    // ignore storage errors
  }
}

const MODE_RANK: Record<AssistantMode, number> = {
  OFF: 0,
  LOCAL: 1,
  TEXT: 2,
  LIVE: 3,
};

function levelToMode(level?: AssistantLevel): AssistantMode {
  if (!level || level === 'NONE') return 'OFF';
  return level;
}

export interface AssistantGateDecision {
  allowed: boolean;
  effectiveMode: AssistantMode;
  useLocalFallback: boolean;
  webSearchAllowed: boolean;
  reason?: string;
  turnsUsedToday: number;
  dailyTurnLimit: number;
  liveMinutesUsedToday: number;
  dailyLiveMinutesLimit: number;
  exhaustedPolicy: AssistantExhaustedPolicy;
}

export function evaluateAssistantGate(params: {
  user: User | null;
  license: AccountLicense | null;
  isLiveVoice?: boolean;
}): AssistantGateDecision {
  const { user, license, isLiveVoice = false } = params;
  const usage = loadUsage();

  // If no cloud license doc yet, default to TEXT so local/demo web mode works seamlessly
  // unless an explicit license sets assistantMode = 'OFF'
  const licenseMode: AssistantMode = license ? license.assistantMode : 'TEXT';
  const webSearchAllowed = license ? Boolean(license.assistantWebSearch) : true;
  const dailyTurnLimit = license ? Math.max(0, license.assistantDailyTurns) : 200;
  const dailyLiveMinutesLimit = license ? Math.max(0, license.assistantDailyLiveMinutes) : 30;
  const turnsPerMinuteLimit = license ? Math.max(1, license.assistantTurnsPerMinute) : 20;
  const exhaustedPolicy: AssistantExhaustedPolicy = license?.assistantWhenExhausted ?? 'LOCAL';
  const allowedRolesCsv = (license?.assistantRoles || 'ADMIN,SUPERVISOR').trim();

  const userRoleNorm = user ? normalizeRole(user.role) : 'CASHIER';
  const allowedRoles = allowedRolesCsv
    .split(',')
    .map((r) => normalizeRole(r.trim()))
    .filter(Boolean);

  if (licenseMode === 'OFF') {
    return {
      allowed: false,
      effectiveMode: 'OFF',
      useLocalFallback: false,
      webSearchAllowed: false,
      reason: 'El asistente Oli está desactivado en tu licencia actual.',
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(userRoleNorm)) {
    return {
      allowed: false,
      effectiveMode: 'OFF',
      useLocalFallback: false,
      webSearchAllowed: false,
      reason: `Tu rol (${userRoleNorm}) no tiene habilitado el asistente Oli según la licencia.`,
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  const userLevelMode: AssistantMode = user?.assistantLevel ? levelToMode(user.assistantLevel) : licenseMode;
  if (userLevelMode === 'OFF') {
    return {
      allowed: false,
      effectiveMode: 'OFF',
      useLocalFallback: false,
      webSearchAllowed: false,
      reason: 'Tu usuario tiene el asistente Oli desactivado (NONE).',
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  const effectiveMode: AssistantMode =
    MODE_RANK[userLevelMode] < MODE_RANK[licenseMode] ? userLevelMode : licenseMode;

  if (effectiveMode === 'LOCAL') {
    return {
      allowed: true,
      effectiveMode: 'LOCAL',
      useLocalFallback: true,
      webSearchAllowed: false,
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  // Rate limit per minute
  const recentTurns = usage.turnTimestampsMs.filter((t) => Date.now() - t < 60_000);
  if (recentTurns.length >= turnsPerMinuteLimit) {
    return {
      allowed: false,
      effectiveMode,
      useLocalFallback: exhaustedPolicy === 'LOCAL',
      webSearchAllowed: false,
      reason: `Límite de velocidad alcanzado (${turnsPerMinuteLimit} turnos/min). Espera unos segundos.`,
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  // Daily turn cap
  if (dailyTurnLimit > 0 && usage.turnsToday >= dailyTurnLimit) {
    return {
      allowed: exhaustedPolicy === 'LOCAL',
      effectiveMode: exhaustedPolicy === 'LOCAL' ? 'LOCAL' : effectiveMode,
      useLocalFallback: exhaustedPolicy === 'LOCAL',
      webSearchAllowed: false,
      reason:
        exhaustedPolicy === 'LOCAL'
          ? `Cupo diario (${dailyTurnLimit} turnos) agotado. Oli respondió en modo local.`
          : `Cupo diario (${dailyTurnLimit} turnos) agotado. Solicita ampliación de licencia.`,
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  // Daily live voice minutes cap
  if (isLiveVoice && (effectiveMode !== 'LIVE' || (dailyLiveMinutesLimit > 0 && usage.liveMinutesToday >= dailyLiveMinutesLimit))) {
    return {
      allowed: effectiveMode === 'LIVE' && exhaustedPolicy === 'LOCAL',
      effectiveMode: effectiveMode === 'LIVE' ? 'TEXT' : effectiveMode,
      useLocalFallback: exhaustedPolicy === 'LOCAL',
      webSearchAllowed,
      reason:
        effectiveMode !== 'LIVE'
          ? 'El modo voz en vivo (LIVE) no está habilitado en tu licencia o perfil.'
          : `Límite diario de voz en vivo (${dailyLiveMinutesLimit} min) agotado.`,
      turnsUsedToday: usage.turnsToday,
      dailyTurnLimit,
      liveMinutesUsedToday: usage.liveMinutesToday,
      dailyLiveMinutesLimit,
      exhaustedPolicy,
    };
  }

  return {
    allowed: true,
    effectiveMode,
    useLocalFallback: false,
    webSearchAllowed,
    turnsUsedToday: usage.turnsToday,
    dailyTurnLimit,
    liveMinutesUsedToday: usage.liveMinutesToday,
    dailyLiveMinutesLimit,
    exhaustedPolicy,
  };
}

export function recordAssistantTurnUsage(liveMinutesDelta = 0): void {
  const usage = loadUsage();
  const now = Date.now();
  usage.turnsToday += 1;
  if (liveMinutesDelta > 0) {
    usage.liveMinutesToday += liveMinutesDelta;
  }
  usage.turnTimestampsMs = [...usage.turnTimestampsMs.filter((t) => now - t < 60_000), now];
  saveUsage(usage);
}

export function getAssistantUsageSnapshot(): { turnsToday: number; liveMinutesToday: number } {
  const u = loadUsage();
  return { turnsToday: u.turnsToday, liveMinutesToday: u.liveMinutesToday };
}
