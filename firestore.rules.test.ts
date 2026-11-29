import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rules = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

test('firestore.rules enforces default-deny safety net and verified email gate', () => {
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  assert.match(rules, /rules_version = '2';/);
});

test('every collection in firebase-blueprint.json has an explicit match block in firestore.rules', () => {
  const paths = Object.keys(blueprint.firestore);
  assert.ok(paths.length >= 30, 'Expected all blueprint collections including new modules');
  for (const colPath of paths) {
    const colName = colPath.split('/')[1];
    assert.ok(
      rules.includes(`match /${colName}/`),
      `Missing match block for collection ${colName}`
    );
  }
});

test('immutable auditLogs, immutable whatsapp_audit_logs/webhook_events, and no blanket isSignedIn list reads exist', () => {
  assert.match(rules, /match \/auditLogs\/\{logId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
  assert.match(rules, /match \/whatsapp_audit_logs\/\{logId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
  assert.match(rules, /match \/whatsapp_webhook_events\/\{eventId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
  assert.match(rules, /match \/suppressionList\/\{suppressionId\}[\s\S]*allow update: if false;/);
  assert.match(rules, /'Do Not Contact'/);
  assert.doesNotMatch(rules, /allow list:\s*if\s*isSignedIn\(\);/);
  assert.doesNotMatch(rules, /allow read:\s*if\s*isSignedIn\(\);/);
  assert.match(rules, /match \/integrationSettings\/\{integrationId\}[\s\S]*allow list: if isVerifiedUser\(\)/);
  assert.doesNotMatch(rules, /kapsoApiKey|webhookSecret/);
});
