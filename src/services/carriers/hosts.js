'use strict';
/**
 * The one place that decides which host a carrier's calls go to.
 *
 * No adapter holds a URL. Each one asks here, passing the environment stored on
 * the merchant's connection, so two things cannot happen quietly: a production
 * key sent to a sandbox host, and a new carrier hardcoding its own address.
 *
 * A carrier that documents one environment has one entry. A carrier with a
 * sandbox has both, and the default is production whenever the carrier has one:
 * a merchant is connecting his real account, and the sandbox is the exception a
 * developer picks on purpose.
 *
 * ZENO_CARRIER_HOST_<CARRIER>_<ENVIRONMENT> overrides one host at run time, for
 * a carrier that moves its API, and for tests that answer with a local server
 * instead of the carrier.
 */
const HOSTS = {
  shipblu: {
    staging: 'https://api.staging.shipblu.com/api/v1',
    production: 'https://api.shipblu.com/api/v1'
  },
  bosta: {
    production: 'https://app.bosta.co/api/v2'
  }
};

function environmentsFor(carrier) {
  return Object.keys(HOSTS[carrier] || {});
}

/** Production when the carrier has it, the only documented one otherwise. */
function defaultEnvironment(carrier) {
  const documented = environmentsFor(carrier);
  if (!documented.length) return 'production';
  return documented.includes('production') ? 'production' : documented[0];
}

/**
 * The base URL for one call. An environment the carrier does not document is
 * not trusted: it falls back to the carrier's default rather than inventing a
 * host, so a stale or forged value cannot send a key somewhere new.
 */
function baseUrl(carrier, environment) {
  const documented = environmentsFor(carrier);
  if (!documented.length) return null;
  const env = documented.includes(environment) ? environment : defaultEnvironment(carrier);
  const override = process.env[`ZENO_CARRIER_HOST_${String(carrier).toUpperCase()}_${env.toUpperCase()}`];
  return override || HOSTS[carrier][env];
}

module.exports = { HOSTS, environmentsFor, defaultEnvironment, baseUrl };
