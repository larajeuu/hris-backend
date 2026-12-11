const { hash, verify, Algorithm } = require('@node-rs/argon2');
const bcrypt = require('bcryptjs');

const ARGON2_OPTIONS = {
  algorithm: Algorithm.Argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

const isBcryptHash = (storedHash) => typeof storedHash === 'string' && /^\$2[aby]\$/.test(storedHash);

function hashPassword(plain) {
  return hash(plain, ARGON2_OPTIONS);
}

// Hash lama (bcrypt, dari seed lama) tetap bisa dipakai login, lalu diganti ke Argon2id
function needsRehash(storedHash) {
  return isBcryptHash(storedHash);
}

async function verifyPassword(plain, storedHash) {
  if (typeof plain !== 'string' || typeof storedHash !== 'string') return false;
  try {
    if (isBcryptHash(storedHash)) return await bcrypt.compare(plain, storedHash);
    return await verify(storedHash, plain);
  } catch {
    // hash tidak dikenali dianggap tidak cocok
    return false;
  }
}

module.exports = { hashPassword, verifyPassword, needsRehash };
