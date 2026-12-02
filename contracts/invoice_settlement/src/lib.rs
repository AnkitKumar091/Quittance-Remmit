#![no_std]
//! Invoice settlement contract for Quittance.
//!
//! An issuer (freelancer) anchors an invoice by registering the SHA-256 hash of its canonical
//! content together with the payee, token and total due. Payers settle through [`pay`], which
//! transfers tokens **directly from payer to payee** (the contract never holds funds) and records
//! partial payments atomically. Entries are keyed by `(issuer, hash)` so nobody can squat another
//! issuer's invoice id. The contract is permissionless, has no admin and is not upgradeable.
//!
//! [`pay`]: InvoiceSettlement::pay

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env,
};

/// Approximate number of ledgers closed per day (5s ledgers).
pub const DAY_IN_LEDGERS: u32 = 17_280;
/// When an entry's remaining TTL drops below this, writes and `extend_ttl` bump it.
pub const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
/// Target TTL after an extension (below the network maximum).
pub const TTL_EXTEND_TO: u32 = 120 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum InvoiceStatus {
    Open = 0,
    Paid = 1,
    Voided = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Invoice {
    /// Account that receives payments.
    pub payee: Address,
    /// Stellar Asset Contract (or SEP-41 token) the invoice is payable in.
    pub token: Address,
    /// Total due, in the token's base units.
    pub amount: i128,
    /// Amount paid so far through this contract. Always `0 <= paid <= amount`.
    pub paid: i128,
    pub status: InvoiceStatus,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Invoice(Address, BytesN<32>),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// No invoice is registered under `(issuer, id)`.
    NotFound = 1,
    /// `(issuer, id)` is already registered.
    AlreadyExists = 2,
    /// Amount is zero, negative, or arithmetic would overflow.
    InvalidAmount = 3,
    /// The invoice is paid or voided.
    NotOpen = 4,
    /// The payment exceeds the remaining balance.
    Overpayment = 5,
    /// The invoice has received payments and can no longer be voided.
    HasPayments = 6,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceCreated {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub id: BytesN<32>,
    pub payee: Address,
    pub token: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoicePaid {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub id: BytesN<32>,
    pub payer: Address,
    pub amount: i128,
    pub paid_total: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceVoided {
    #[topic]
    pub issuer: Address,
    #[topic]
    pub id: BytesN<32>,
}

#[contract]
pub struct InvoiceSettlement;

#[contractimpl]
impl InvoiceSettlement {
    /// Registers an invoice owned by `issuer`. `id` is the SHA-256 of the canonical invoice.
    pub fn create_invoice(
        env: Env,
        issuer: Address,
        id: BytesN<32>,
        payee: Address,
        token: Address,
        amount: i128,
    ) -> Result<(), Error> {
        issuer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Invoice(issuer.clone(), id.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyExists);
        }
        let invoice = Invoice {
            payee: payee.clone(),
            token: token.clone(),
            amount,
            paid: 0,
            status: InvoiceStatus::Open,
        };
        write_invoice(&env, &key, &invoice);
        InvoiceCreated {
            issuer,
            id,
            payee,
            token,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Pays `amount` towards an open invoice. Tokens move directly from `payer` to the payee.
    /// Partial payments are allowed; paying more than the remaining balance is rejected.
    /// Returns the remaining balance.
    pub fn pay(
        env: Env,
        payer: Address,
        issuer: Address,
        id: BytesN<32>,
        amount: i128,
    ) -> Result<i128, Error> {
        payer.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let key = DataKey::Invoice(issuer.clone(), id.clone());
        let mut invoice = read_invoice(&env, &key)?;
        if invoice.status != InvoiceStatus::Open {
            return Err(Error::NotOpen);
        }
        let remaining = invoice
            .amount
            .checked_sub(invoice.paid)
            .ok_or(Error::InvalidAmount)?;
        if amount > remaining {
            return Err(Error::Overpayment);
        }
        invoice.paid = invoice
            .paid
            .checked_add(amount)
            .ok_or(Error::InvalidAmount)?;
        if invoice.paid == invoice.amount {
            invoice.status = InvoiceStatus::Paid;
        }
        // State is written before the external call; any failure reverts the whole invocation.
        write_invoice(&env, &key, &invoice);
        token::TokenClient::new(&env, &invoice.token).transfer(&payer, &invoice.payee, &amount);
        InvoicePaid {
            issuer,
            id,
            payer,
            amount,
            paid_total: invoice.paid,
        }
        .publish(&env);
        Ok(remaining - amount)
    }

    /// Voids an open invoice that has not received any payment.
    pub fn void_invoice(env: Env, issuer: Address, id: BytesN<32>) -> Result<(), Error> {
        issuer.require_auth();
        let key = DataKey::Invoice(issuer.clone(), id.clone());
        let mut invoice = read_invoice(&env, &key)?;
        if invoice.status != InvoiceStatus::Open {
            return Err(Error::NotOpen);
        }
        if invoice.paid > 0 {
            return Err(Error::HasPayments);
        }
        invoice.status = InvoiceStatus::Voided;
        write_invoice(&env, &key, &invoice);
        InvoiceVoided { issuer, id }.publish(&env);
        Ok(())
    }

    /// Returns the invoice registered by `issuer` under `id`.
    pub fn get_invoice(env: Env, issuer: Address, id: BytesN<32>) -> Result<Invoice, Error> {
        read_invoice(&env, &DataKey::Invoice(issuer, id))
    }

    /// Bumps the entry's TTL. Permissionless, so a payer can keep an unpaid invoice alive.
    pub fn extend_ttl(env: Env, issuer: Address, id: BytesN<32>) -> Result<(), Error> {
        let key = DataKey::Invoice(issuer, id);
        let storage = env.storage().persistent();
        if !storage.has(&key) {
            return Err(Error::NotFound);
        }
        storage.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        Ok(())
    }
}

fn read_invoice(env: &Env, key: &DataKey) -> Result<Invoice, Error> {
    env.storage().persistent().get(key).ok_or(Error::NotFound)
}

fn write_invoice(env: &Env, key: &DataKey, invoice: &Invoice) {
    let storage = env.storage().persistent();
    storage.set(key, invoice);
    storage.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
