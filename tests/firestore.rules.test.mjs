/**
 * Pruebas de seguridad para firestore.rules (Firebase Firestore Emulator).
 *
 * Cómo ejecutar localmente (requiere Java + @firebase/rules-unit-testing):
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore "node --test tests/firestore.rules.test.mjs"
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';

const PROJECT_ID = 'smartpos286-rules-test';
let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'admins', 'admin-uid'), { role: 'admin' });
    await setDoc(doc(ctx.firestore(), 'users', 'user-b', 'products', 'prod_b'), {
      userId: 'user-b',
      code: 'B-01',
      name: 'Producto B',
      priceUsd: 5,
      stock: 10,
    });
  });
});

after(async () => {
  await testEnv.cleanup();
});

test('Usuario A no puede leer ni escribir datos de Usuario B', async () => {
  const userA = testEnv.authenticatedContext('user-a', {
    email: 'a@test.com',
    email_verified: true,
  });
  const dbA = userA.firestore();

  await assertFails(getDoc(doc(dbA, 'users', 'user-b', 'products', 'prod_b')));
  await assertFails(
    setDoc(doc(dbA, 'users', 'user-b', 'products', 'prod_hack'), {
      userId: 'user-b',
      code: 'X',
      name: 'Hack',
      priceUsd: 1,
      stock: 1,
    })
  );
});

test('Usuario normal no puede auto-activarse en account_licenses', async () => {
  const userA = testEnv.authenticatedContext('user-a', {
    email: 'a@test.com',
    email_verified: true,
  });
  const dbA = userA.firestore();

  // Intento 1: crear activa
  await assertFails(
    setDoc(doc(dbA, 'account_licenses', 'lic_a_1234567890abcdef'), {
      email: 'a@test.com',
      ownerUid: 'user-a',
      active: true,
      status: 'ACTIVE',
      planCode: '1_YEAR',
      fullTime: false,
      expiryTimestampMs: Date.now() + 86400000,
      unlimitedInventory: true,
      unlimitedDailyInvoices: true,
      ordersEnabled: true,
      catalogEnabled: true,
      assistantMode: 'LIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  // Intento 2: crear LIMITED inactiva válida, luego intentar actualizar a ACTIVE / fullTime / expiración futura
  await assertSucceeds(
    setDoc(doc(dbA, 'account_licenses', 'lic_a_1234567890abcdef'), {
      email: 'a@test.com',
      ownerUid: 'user-a',
      active: false,
      status: 'LIMITED',
      planCode: 'NONE',
      fullTime: false,
      expiryTimestampMs: 0,
      unlimitedInventory: false,
      unlimitedDailyInvoices: false,
      ordersEnabled: false,
      catalogEnabled: false,
      assistantMode: 'OFF',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );

  await assertFails(
    updateDoc(doc(dbA, 'account_licenses', 'lic_a_1234567890abcdef'), {
      active: true,
      status: 'ACTIVE',
      fullTime: true,
      expiryTimestampMs: Date.now() + 86400000 * 365,
    })
  );
});

test('Admin en /admins/{uid} sí puede activar account_licenses', async () => {
  const admin = testEnv.authenticatedContext('admin-uid', {
    email: 'admin@test.com',
    email_verified: true,
  });
  const dbAdmin = admin.firestore();

  await assertSucceeds(
    setDoc(doc(dbAdmin, 'account_licenses', 'lic_a_1234567890abcdef'), {
      email: 'a@test.com',
      ownerUid: 'user-a',
      active: true,
      status: 'ACTIVE',
      planCode: '1_YEAR',
      fullTime: false,
      expiryTimestampMs: Date.now() + 86400000 * 365,
      unlimitedInventory: true,
      unlimitedDailyInvoices: true,
      ordersEnabled: true,
      catalogEnabled: true,
      assistantMode: 'TEXT',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  );
  assert.ok(true);
});

test('Venta con totalUsd negativo es rechazada', async () => {
  const userA = testEnv.authenticatedContext('user-a', {
    email: 'a@test.com',
    email_verified: true,
  });
  const dbA = userA.firestore();

  await assertFails(
    setDoc(doc(dbA, 'users', 'user-a', 'sales', 'sale_neg_1'), {
      userId: 'user-a',
      customerName: 'Cliente',
      timestampMs: Date.now(),
      totalUsd: -10,
      totalBs: -500,
    })
  );
});

test('Producto con stock negativo es rechazado', async () => {
  const userA = testEnv.authenticatedContext('user-a', {
    email: 'a@test.com',
    email_verified: true,
  });
  const dbA = userA.firestore();

  await assertFails(
    setDoc(doc(dbA, 'users', 'user-a', 'products', 'prod_neg_1'), {
      userId: 'user-a',
      code: 'P-NEG',
      name: 'Negativo',
      priceUsd: 2.5,
      stock: -3,
    })
  );
});
