'use strict';
/**
 * Firebase: the Realtime Database answers its shallow root with 200 when the
 * key is allowed and 401 when it is not. The database URL is what the person
 * pastes (https://project-default-rtdb.firebaseio.com), not the project id,
 * because that is the address the data actually lives at.
 */
const provider = 'firebase';

async function verify({ projectUrl, key, fetchImpl }) {
  const res = await fetchImpl(`${projectUrl}/.json?shallow=true`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${key}` }
  });
  if (res.status === 200 || res.status === 204) return { ok: true };
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'المفتاح مرفوض من قاعدة البيانات (401)' };
  if (res.status === 404) return { ok: false, reason: 'الرابط مش قاعدة بيانات Firebase شغالة' };
  return { ok: false, reason: `قاعدة البيانات ردت بحالة ${res.status}` };
}

module.exports = {
  provider,
  labelAr: 'Firebase',
  labelEn: 'Firebase',
  urlHint: 'https://project-default-rtdb.firebaseio.com',
  verify
};
