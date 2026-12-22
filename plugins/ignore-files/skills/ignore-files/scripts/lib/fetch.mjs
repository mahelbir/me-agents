const certificateErrorCodes = [
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
];

let isSystemCaNeeded = false;

export async function fetchBundledCaFirst(requestUrl, requestInit) {
  const { getCACertificates, setDefaultCACertificates } = await import('node:tls');
  if (process.env.NODE_USE_SYSTEM_CA !== '1' || !setDefaultCACertificates || isSystemCaNeeded) {
    return fetch(requestUrl, requestInit);
  }
  const bundledCertificates = [...getCACertificates('bundled'), ...getCACertificates('extra')];
  setDefaultCACertificates(bundledCertificates);
  try {
    return await fetch(requestUrl, requestInit);
  } catch (error) {
    if (!certificateErrorCodes.includes(error.cause?.code)) throw error;
    isSystemCaNeeded = true;
    setDefaultCACertificates([...bundledCertificates, ...getCACertificates('system')]);
    return fetch(requestUrl, requestInit);
  }
}
