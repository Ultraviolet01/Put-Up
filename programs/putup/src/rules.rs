//! Pure rules, no Solana runtime: the verdict message, reading an ed25519 precompile instruction,
//! and counting verdicts. Tested natively with `cargo test`; the program calls the same code.

pub const ED25519_PROGRAM_ID: [u8; 32] = [
    3, 125, 70, 214, 124, 147, 251, 190, 18, 249, 66, 143, 131, 141, 64, 255, 5, 112, 116, 73, 39, 244, 138, 100, 252, 202, 112, 68, 128, 0, 0, 0,
]; // Ed25519SigVerify111111111111111111111111111

/// The exact bytes a judge signs. Same as services/resolver/src/verdict.js verdictMessage.
pub fn verdict_message(claim_id: &str, source_hash: &str, nonce: &str, answer: bool) -> Vec<u8> {
    format!("putup:v1|{}|{}|{}|{}", claim_id, source_hash, nonce, if answer { "TRUE" } else { "FALSE" }).into_bytes()
}

pub fn is_hex(s: &str, len: usize) -> bool { s.len() == len && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
pub fn source_hash_ok(s: &str) -> bool { s.len() == 71 && s.starts_with("sha256:") && is_hex(&s[7..], 64) }

/// One signature from an ed25519 precompile instruction's data: (public key, message).
/// Only signatures whose key, signature and message all live inside this same instruction count
/// (index u16::MAX), so an instruction can't point at bytes somewhere else in the transaction.
/// The runtime has already checked the signature itself, or the transaction would have failed.
pub fn ed25519_entries(data: &[u8]) -> Result<Vec<([u8; 32], Vec<u8>)>, &'static str> {
    let n = *data.first().ok_or("empty ed25519 instruction")? as usize;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let o = 2 + i * 14;
        let f = |k: usize| -> Result<usize, &'static str> { data.get(o + k..o + k + 2).map(|b| u16::from_le_bytes([b[0], b[1]]) as usize).ok_or("short ed25519 offsets") };
        let (sig_ix, pk_off, pk_ix, msg_off, msg_len, msg_ix) = (f(2)?, f(4)?, f(6)?, f(8)?, f(10)?, f(12)?);
        if sig_ix != 0xFFFF || pk_ix != 0xFFFF || msg_ix != 0xFFFF { return Err("ed25519 data must be inside its own instruction"); }
        let pk: [u8; 32] = data.get(pk_off..pk_off + 32).ok_or("bad key offset")?.try_into().map_err(|_| "bad key")?;
        let msg = data.get(msg_off..msg_off + msg_len).ok_or("bad message offset")?.to_vec();
        out.push((pk, msg));
    }
    Ok(out)
}

/// Count distinct registered judges that signed exactly `msg`, and how many vendors they cover.
/// `judges` is (key, vendor). A key signing twice counts once.
pub fn tally(judges: &[([u8; 32], [u8; 16])], signed: &[([u8; 32], Vec<u8>)], msg: &[u8]) -> (usize, usize) {
    let mut keys: Vec<[u8; 32]> = Vec::new();
    let mut vendors: Vec<[u8; 16]> = Vec::new();
    for (pk, m) in signed {
        if m.as_slice() != msg || keys.contains(pk) { continue; }
        if let Some((_, v)) = judges.iter().find(|(k, _)| k == pk) {
            keys.push(*pk);
            if !vendors.contains(v) { vendors.push(*v); }
        }
    }
    (keys.len(), vendors.len())
}

/// First ruling: at least 2 judges from at least 2 vendors. After a dispute: every registered judge.
pub fn enough(judges: usize, signed: usize, vendors: usize, disputed: bool) -> bool {
    if disputed { judges >= 2 && signed == judges && vendors >= 2 } else { signed >= 2 && vendors >= 2 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn ix(entries: &[(&SigningKey, &[u8])]) -> Vec<u8> {
        // Same layout as Ed25519Program.createInstructionWithPublicKey, several signatures in one instruction.
        let n = entries.len(); let header = 2 + 14 * n; let mut data = vec![n as u8, 0]; let mut body = Vec::new();
        for (k, m) in entries {
            let pk_off = header + body.len(); body.extend_from_slice(k.verifying_key().as_bytes());
            let sig_off = header + body.len(); body.extend_from_slice(&k.sign(m).to_bytes());
            let msg_off = header + body.len(); body.extend_from_slice(m);
            for v in [sig_off, 0xFFFF, pk_off, 0xFFFF, msg_off, m.len(), 0xFFFF] { data.extend_from_slice(&(v as u16).to_le_bytes()); }
        }
        data.extend(body); data
    }
    const A: [u8; 16] = *b"anthropic\0\0\0\0\0\0\0"; const G: [u8; 16] = *b"google\0\0\0\0\0\0\0\0\0\0";
    fn keys() -> (SigningKey, SigningKey, SigningKey) { (SigningKey::from_bytes(&[1; 32]), SigningKey::from_bytes(&[2; 32]), SigningKey::from_bytes(&[3; 32])) }

    #[test]
    fn message_matches_the_off_chain_resolver() {
        assert_eq!(verdict_message("3ce9317f31388d3e", "sha256:ab", "0011", true), b"putup:v1|3ce9317f31388d3e|sha256:ab|0011|TRUE".to_vec());
        assert!(source_hash_ok(&format!("sha256:{}", "a".repeat(64)))); assert!(!source_hash_ok(&format!("sha256:{}", "A".repeat(64))));
        assert!(is_hex("0123abcd", 8)); assert!(!is_hex("0123abcg", 8));
    }
    #[test]
    fn two_vendors_needed_and_wrong_messages_dont_count() {
        let (a, g, a2) = keys(); let reg = [(a.verifying_key().to_bytes(), A), (g.verifying_key().to_bytes(), G), (a2.verifying_key().to_bytes(), A)];
        let m = verdict_message("c", "h", "n", true); let other = verdict_message("c", "h", "n", false);
        let e = ed25519_entries(&ix(&[(&a, &m), (&g, &m)])).unwrap(); let (s, v) = tally(&reg, &e, &m); assert_eq!((s, v), (2, 2)); assert!(enough(3, s, v, false));
        let e = ed25519_entries(&ix(&[(&a, &m), (&a2, &m)])).unwrap(); let (s, v) = tally(&reg, &e, &m); assert_eq!((s, v), (2, 1)); assert!(!enough(3, s, v, false)); // one vendor
        let e = ed25519_entries(&ix(&[(&a, &m), (&a, &m), (&g, &other)])).unwrap(); assert_eq!(tally(&reg, &e, &m), (1, 1)); // repeat and wrong answer
        let stranger = SigningKey::from_bytes(&[9; 32]); let e = ed25519_entries(&ix(&[(&a, &m), (&stranger, &m)])).unwrap(); assert_eq!(tally(&reg, &e, &m), (1, 1));
    }
    #[test]
    fn after_a_dispute_every_judge_must_sign() {
        assert!(!enough(3, 2, 2, true)); assert!(enough(3, 3, 2, true)); assert!(!enough(1, 1, 1, true));
    }
    #[test]
    fn offsets_pointing_outside_the_instruction_are_refused() {
        let (a, _, _) = keys(); let m = b"x".to_vec(); let mut d = ix(&[(&a, &m)]);
        d[2 + 6] = 0; d[2 + 7] = 0; // public key "in instruction 0"
        assert!(ed25519_entries(&d).is_err()); assert!(ed25519_entries(&[]).is_err()); assert!(ed25519_entries(&[1, 0, 0]).is_err());
    }
}
