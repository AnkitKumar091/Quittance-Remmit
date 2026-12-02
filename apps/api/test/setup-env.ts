import { Keypair } from '@stellar/stellar-sdk';
import { config } from 'dotenv';

// Loads apps/api/.env for local runs; CI provides variables directly.
config({ quiet: true });

// Tests never run background jobs or call real rate providers implicitly, and always have
// secrets, even on a fresh clone.
process.env.NODE_ENV = 'test';
process.env.INGEST_ENABLED = 'false';
process.env.REMINDERS_ENABLED = 'false';
process.env.RATE_LIMIT_ENABLED = 'false';
process.env.JWT_SECRET ||= 'test-secret-that-is-at-least-32-characters-long';
process.env.AUTH_SIGNING_SECRET ||= Keypair.random().secret();
