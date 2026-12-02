extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    BytesN, Env, IntoVal, Symbol,
};

struct Setup {
    env: Env,
    contract: Address,
    client: InvoiceSettlementClient<'static>,
    issuer: Address,
    payee: Address,
    payer: Address,
    token: Address,
}

const TOTAL: i128 = 1_000;

fn setup() -> Setup {
    setup_with_min_ttl(4_096)
}

/// `min_persistent_ttl` is the TTL every new persistent entry starts with. TTL tests use a long
/// one so that token balances and contract instances outlive the ledger jumps they make.
fn setup_with_min_ttl(min_persistent_ttl: u32) -> Setup {
    let env = Env::default();
    env.ledger().with_mut(|li| {
        li.min_persistent_entry_ttl = min_persistent_ttl;
        li.max_entry_ttl = 6_312_000;
    });
    let contract = env.register(InvoiceSettlement, ());
    let client = InvoiceSettlementClient::new(&env, &contract);
    let issuer = Address::generate(&env);
    let payee = Address::generate(&env);
    let payer = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(token_admin)
        .address();
    Setup {
        env,
        contract,
        client,
        issuer,
        payee,
        payer,
        token,
    }
}

fn id(env: &Env, seed: u8) -> BytesN<32> {
    BytesN::from_array(env, &[seed; 32])
}

/// Mocks all auths, creates an invoice of TOTAL and funds the payer with `balance`.
fn open_invoice(s: &Setup, seed: u8, balance: i128) -> BytesN<32> {
    s.env.mock_all_auths();
    let invoice_id = id(&s.env, seed);
    s.client
        .create_invoice(&s.issuer, &invoice_id, &s.payee, &s.token, &TOTAL);
    if balance > 0 {
        StellarAssetClient::new(&s.env, &s.token).mint(&s.payer, &balance);
    }
    invoice_id
}

fn balance(s: &Setup, who: &Address) -> i128 {
    TokenClient::new(&s.env, &s.token).balance(who)
}

fn ttl(s: &Setup, invoice_id: &BytesN<32>) -> u32 {
    s.env.as_contract(&s.contract, || {
        s.env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Invoice(s.issuer.clone(), invoice_id.clone()))
    })
}

// ---------------------------------------------------------------- create_invoice

#[test]
fn create_then_get_returns_open_invoice() {
    let s = setup();
    let invoice_id = open_invoice(&s, 1, 0);

    assert_eq!(
        s.client.get_invoice(&s.issuer, &invoice_id),
        Invoice {
            payee: s.payee.clone(),
            token: s.token.clone(),
            amount: TOTAL,
            paid: 0,
            status: InvoiceStatus::Open,
        }
    );
}

#[test]
fn create_is_authorized_by_the_issuer() {
    let s = setup();
    let invoice_id = open_invoice(&s, 2, 0);

    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.issuer);
    match &auths[0].1.function {
        soroban_sdk::testutils::AuthorizedFunction::Contract((contract, name, args)) => {
            assert_eq!(contract, &s.contract);
            assert_eq!(name, &Symbol::new(&s.env, "create_invoice"));
            let expected_args: soroban_sdk::Vec<soroban_sdk::Val> = (
                s.issuer.clone(),
                invoice_id.clone(),
                s.payee.clone(),
                s.token.clone(),
                TOTAL,
            )
                .into_val(&s.env);
            assert_eq!(args.len(), expected_args.len());
        }
        _ => panic!("expected a contract invocation"),
    }
}

#[test]
fn create_fails_when_signed_by_someone_else() {
    let s = setup();
    let attacker = Address::generate(&s.env);
    let invoice_id = id(&s.env, 3);
    let args = (
        s.issuer.clone(),
        invoice_id.clone(),
        s.payee.clone(),
        s.token.clone(),
        TOTAL,
    )
        .into_val(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "create_invoice",
            args,
            sub_invokes: &[],
        },
    }]);

    let result = s
        .client
        .try_create_invoice(&s.issuer, &invoice_id, &s.payee, &s.token, &TOTAL);

    assert!(result.is_err());
    assert_eq!(
        s.client.try_get_invoice(&s.issuer, &invoice_id),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn create_rejects_zero_and_negative_amounts() {
    let s = setup();
    s.env.mock_all_auths();
    let invoice_id = id(&s.env, 4);

    for amount in [0_i128, -1, i128::MIN] {
        assert_eq!(
            s.client
                .try_create_invoice(&s.issuer, &invoice_id, &s.payee, &s.token, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
}

#[test]
fn create_rejects_duplicate_id_for_same_issuer() {
    let s = setup();
    let invoice_id = open_invoice(&s, 5, 0);

    assert_eq!(
        s.client
            .try_create_invoice(&s.issuer, &invoice_id, &s.payee, &s.token, &99),
        Err(Ok(Error::AlreadyExists))
    );
    assert_eq!(s.client.get_invoice(&s.issuer, &invoice_id).amount, TOTAL);
}

#[test]
fn same_id_under_different_issuers_is_independent() {
    let s = setup();
    let invoice_id = open_invoice(&s, 6, 0);
    let other_issuer = Address::generate(&s.env);

    s.client
        .create_invoice(&other_issuer, &invoice_id, &s.payee, &s.token, &20);

    assert_eq!(s.client.get_invoice(&s.issuer, &invoice_id).amount, TOTAL);
    assert_eq!(s.client.get_invoice(&other_issuer, &invoice_id).amount, 20);
}

#[test]
fn create_extends_entry_ttl() {
    let s = setup();
    let invoice_id = open_invoice(&s, 8, 0);
    assert_eq!(ttl(&s, &invoice_id), TTL_EXTEND_TO);
}

#[test]
fn create_emits_invoice_created_event() {
    let s = setup();
    s.env.mock_all_auths();
    let invoice_id = id(&s.env, 9);

    s.client
        .create_invoice(&s.issuer, &invoice_id, &s.payee, &s.token, &42);

    let expected = InvoiceCreated {
        issuer: s.issuer.clone(),
        id: invoice_id.clone(),
        payee: s.payee.clone(),
        token: s.token.clone(),
        amount: 42,
    };
    assert_eq!(
        s.env.events().all(),
        std::vec![expected.to_xdr(&s.env, &s.contract)]
    );
}

// ---------------------------------------------------------------- get_invoice

#[test]
fn get_unknown_invoice_returns_not_found() {
    let s = setup();
    assert_eq!(
        s.client.try_get_invoice(&s.issuer, &id(&s.env, 7)),
        Err(Ok(Error::NotFound))
    );
}

// ---------------------------------------------------------------- pay

#[test]
fn full_payment_moves_tokens_to_payee_and_marks_paid() {
    let s = setup();
    let invoice_id = open_invoice(&s, 10, TOTAL);

    let remaining = s
        .client
        .pay(&s.payer, &s.issuer, &invoice_id, &TOTAL);

    assert_eq!(remaining, 0);
    assert_eq!(balance(&s, &s.payer), 0);
    assert_eq!(balance(&s, &s.payee), TOTAL);
    assert_eq!(balance(&s, &s.contract), 0, "contract never holds funds");
    let invoice = s.client.get_invoice(&s.issuer, &invoice_id);
    assert_eq!(invoice.paid, TOTAL);
    assert_eq!(invoice.status, InvoiceStatus::Paid);
}

#[test]
fn instalments_accumulate_until_paid() {
    let s = setup();
    let invoice_id = open_invoice(&s, 11, TOTAL);

    assert_eq!(s.client.pay(&s.payer, &s.issuer, &invoice_id, &300), 700);
    let invoice = s.client.get_invoice(&s.issuer, &invoice_id);
    assert_eq!(invoice.paid, 300);
    assert_eq!(invoice.status, InvoiceStatus::Open);

    assert_eq!(s.client.pay(&s.payer, &s.issuer, &invoice_id, &700), 0);
    assert_eq!(
        s.client.get_invoice(&s.issuer, &invoice_id).status,
        InvoiceStatus::Paid
    );
    assert_eq!(balance(&s, &s.payee), TOTAL);
}

#[test]
fn pay_is_authorized_by_the_payer() {
    let s = setup();
    let invoice_id = open_invoice(&s, 12, TOTAL);

    s.client.pay(&s.payer, &s.issuer, &invoice_id, &100);

    let auths = s.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, s.payer);
    match &auths[0].1.function {
        soroban_sdk::testutils::AuthorizedFunction::Contract((contract, name, _)) => {
            assert_eq!(contract, &s.contract);
            assert_eq!(name, &Symbol::new(&s.env, "pay"));
        }
        _ => panic!("expected a contract invocation"),
    }
}

#[test]
fn pay_fails_without_payer_signature() {
    let s = setup();
    let invoice_id = open_invoice(&s, 13, TOTAL);
    let thief = Address::generate(&s.env);
    let args = (s.payer.clone(), s.issuer.clone(), invoice_id.clone(), 100_i128).into_val(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &thief,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "pay",
            args,
            sub_invokes: &[],
        },
    }]);

    assert!(s
        .client
        .try_pay(&s.payer, &s.issuer, &invoice_id, &100)
        .is_err());
    assert_eq!(balance(&s, &s.payer), TOTAL);
    assert_eq!(s.client.get_invoice(&s.issuer, &invoice_id).paid, 0);
}

#[test]
fn pay_rejects_overpayment() {
    let s = setup();
    let invoice_id = open_invoice(&s, 14, TOTAL + 1);

    assert_eq!(
        s.client
            .try_pay(&s.payer, &s.issuer, &invoice_id, &(TOTAL + 1)),
        Err(Ok(Error::Overpayment))
    );
    s.client.pay(&s.payer, &s.issuer, &invoice_id, &600);
    assert_eq!(
        s.client.try_pay(&s.payer, &s.issuer, &invoice_id, &401),
        Err(Ok(Error::Overpayment))
    );
    assert_eq!(balance(&s, &s.payee), 600);
}

#[test]
fn pay_rejects_zero_and_negative_amounts() {
    let s = setup();
    let invoice_id = open_invoice(&s, 15, TOTAL);

    for amount in [0_i128, -5, i128::MIN] {
        assert_eq!(
            s.client.try_pay(&s.payer, &s.issuer, &invoice_id, &amount),
            Err(Ok(Error::InvalidAmount))
        );
    }
}

#[test]
fn pay_rejects_unknown_invoice() {
    let s = setup();
    s.env.mock_all_auths();
    assert_eq!(
        s.client
            .try_pay(&s.payer, &s.issuer, &id(&s.env, 16), &1),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn pay_rejects_paid_and_voided_invoices() {
    let s = setup();
    let paid = open_invoice(&s, 17, TOTAL + 10);
    s.client.pay(&s.payer, &s.issuer, &paid, &TOTAL);
    assert_eq!(
        s.client.try_pay(&s.payer, &s.issuer, &paid, &1),
        Err(Ok(Error::NotOpen))
    );

    let voided = id(&s.env, 18);
    s.client
        .create_invoice(&s.issuer, &voided, &s.payee, &s.token, &TOTAL);
    s.client.void_invoice(&s.issuer, &voided);
    assert_eq!(
        s.client.try_pay(&s.payer, &s.issuer, &voided, &1),
        Err(Ok(Error::NotOpen))
    );
}

#[test]
fn pay_fails_atomically_when_payer_lacks_funds() {
    let s = setup();
    let invoice_id = open_invoice(&s, 19, 10);

    assert!(s
        .client
        .try_pay(&s.payer, &s.issuer, &invoice_id, &500)
        .is_err());
    let invoice = s.client.get_invoice(&s.issuer, &invoice_id);
    assert_eq!(invoice.paid, 0, "state write is rolled back");
    assert_eq!(invoice.status, InvoiceStatus::Open);
}

#[test]
fn pay_emits_invoice_paid_event() {
    let s = setup();
    let invoice_id = open_invoice(&s, 20, TOTAL);

    s.client.pay(&s.payer, &s.issuer, &invoice_id, &250);

    let expected = InvoicePaid {
        issuer: s.issuer.clone(),
        id: invoice_id.clone(),
        payer: s.payer.clone(),
        amount: 250,
        paid_total: 250,
    }
    .to_xdr(&s.env, &s.contract);
    let events = s.env.events().all();
    assert!(
        events.iter().any(|event| event == &expected),
        "InvoicePaid event not found"
    );
}

#[test]
fn pay_refreshes_ttl() {
    let s = setup_with_min_ttl(3_000_000);
    let invoice_id = open_invoice(&s, 21, TOTAL);
    let start = s.env.ledger().sequence();
    s.env
        .ledger()
        .set_sequence_number(start + 3_000_000 - TTL_THRESHOLD + 10);
    assert!(ttl(&s, &invoice_id) < TTL_THRESHOLD);

    s.client.pay(&s.payer, &s.issuer, &invoice_id, &1);

    assert_eq!(ttl(&s, &invoice_id), TTL_EXTEND_TO);
}

// ---------------------------------------------------------------- void_invoice

#[test]
fn void_marks_unpaid_invoice_voided() {
    let s = setup();
    let invoice_id = open_invoice(&s, 22, 0);

    s.client.void_invoice(&s.issuer, &invoice_id);

    assert_eq!(
        s.client.get_invoice(&s.issuer, &invoice_id).status,
        InvoiceStatus::Voided
    );
    assert_eq!(
        s.client.try_void_invoice(&s.issuer, &invoice_id),
        Err(Ok(Error::NotOpen))
    );
}

#[test]
fn void_rejects_partially_paid_invoice() {
    let s = setup();
    let invoice_id = open_invoice(&s, 23, TOTAL);
    s.client.pay(&s.payer, &s.issuer, &invoice_id, &1);

    assert_eq!(
        s.client.try_void_invoice(&s.issuer, &invoice_id),
        Err(Ok(Error::HasPayments))
    );
}

#[test]
fn void_rejects_unknown_invoice() {
    let s = setup();
    s.env.mock_all_auths();
    assert_eq!(
        s.client.try_void_invoice(&s.issuer, &id(&s.env, 24)),
        Err(Ok(Error::NotFound))
    );
}

#[test]
fn void_requires_issuer_signature() {
    let s = setup();
    let invoice_id = open_invoice(&s, 25, 0);
    let args = (s.issuer.clone(), invoice_id.clone()).into_val(&s.env);
    s.env.mock_auths(&[MockAuth {
        address: &s.payee,
        invoke: &MockAuthInvoke {
            contract: &s.contract,
            fn_name: "void_invoice",
            args,
            sub_invokes: &[],
        },
    }]);

    assert!(s.client.try_void_invoice(&s.issuer, &invoice_id).is_err());
    assert_eq!(
        s.client.get_invoice(&s.issuer, &invoice_id).status,
        InvoiceStatus::Open
    );
}

#[test]
fn void_emits_event() {
    let s = setup();
    let invoice_id = open_invoice(&s, 26, 0);

    s.client.void_invoice(&s.issuer, &invoice_id);

    let expected = InvoiceVoided {
        issuer: s.issuer.clone(),
        id: invoice_id.clone(),
    }
    .to_xdr(&s.env, &s.contract);
    assert!(s.env.events().all().iter().any(|event| event == &expected));
}

// ---------------------------------------------------------------- extend_ttl

#[test]
fn extend_ttl_is_permissionless_and_restores_ttl() {
    let s = setup_with_min_ttl(3_000_000);
    let invoice_id = open_invoice(&s, 27, 0);
    let start = s.env.ledger().sequence();
    s.env
        .ledger()
        .set_sequence_number(start + 3_000_000 - TTL_THRESHOLD + 10);
    assert!(ttl(&s, &invoice_id) < TTL_THRESHOLD);

    // No auths are mocked for this call: anyone may extend.
    s.env.set_auths(&[]);
    s.client.extend_ttl(&s.issuer, &invoice_id);

    assert_eq!(ttl(&s, &invoice_id), TTL_EXTEND_TO);
}

#[test]
fn extend_ttl_rejects_unknown_invoice() {
    let s = setup();
    assert_eq!(
        s.client.try_extend_ttl(&s.issuer, &id(&s.env, 28)),
        Err(Ok(Error::NotFound))
    );
}
