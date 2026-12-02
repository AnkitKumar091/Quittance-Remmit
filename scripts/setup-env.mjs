#!/usr/bin/env node
// Creates apps/api/.env and apps/web/.env.local from their examples (if missing) and fills in
// freshly generated secrets. Safe to re-run: existing files and values are never overwritten.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/api/package.json'));
const { Keypair } = require('@stellar/stellar-sdk');

function ensureCopy(example, target) {
  if (existsSync(target)) {
    console.log(`kept existing ${target}`);
    return false;
  }
  copyFileSync(example, target);
  console.log(`created ${target}`);
  return true;
}

function fillBlank(file, key, value) {
  const content = readFileSync(file, 'utf8');
  const blank = new RegExp(`^${key}=[ \\t]*$`, 'm');
  if (blank.test(content)) {
    writeFileSync(file, content.replace(blank, `${key}=${value}`));
    console.log(`  generated ${key}`);
  } else if (!new RegExp(`^${key}=`, 'm').test(content)) {
    writeFileSync(file, `${content.replace(/\n?$/, '\n')}${key}=${value}\n`);
    console.log(`  generated ${key}`);
  }
}

const apiEnv = join(root, 'apps/api/.env');
ensureCopy(join(root, 'apps/api/.env.example'), apiEnv);
fillBlank(apiEnv, 'JWT_SECRET', randomBytes(32).toString('base64url'));
fillBlank(apiEnv, 'AUTH_SIGNING_SECRET', Keypair.random().secret());

ensureCopy(join(root, 'apps/web/.env.example'), join(root, 'apps/web/.env.local'));
