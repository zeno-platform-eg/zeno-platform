'use strict';
/**
 * Supabase: the REST root answers 200 with a valid key and 401 with a wrong
 * one, so verification is one request and no guessing.
 */
const provider = 'supabase';

async function verify({ projectUrl, key, fetchImpl }) {
  const res = await fetchImpl(`${projectUrl}/rest/v1/`, {
    method: 'GET',
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  if (res.status === 200 || res.status === 204 || res.status === 404) return { ok: true };
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'المفتاح مرفوض من المشروع (401)' };
  return { ok: false, reason: `المشروع رد بحالة ${res.status}` };
}

module.exports = {
  provider,
  labelAr: 'Supabase',
  labelEn: 'Supabase',
  urlHint: 'https://xxxx.supabase.co',
  verify
};
