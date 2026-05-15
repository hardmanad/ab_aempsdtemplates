const fetch = require('node-fetch');

const REQUIRED_GROUP = 'PSD_Templates';

async function getServiceToken(clientId, clientSecret) {
  const res = await fetch('https://ims-na1.adobelogin.com/ims/token/v3', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
      scope: 'openid,AdobeID,user_management_sdk',
    }).toString(),
  });
  if (!res.ok) throw new Error(`Service token request failed: ${res.status}`);
  const { access_token } = await res.json();
  return access_token;
}

async function getUserEmail(userToken) {
  const res = await fetch('https://ims-na1.adobelogin.com/ims/profile/v1', {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  if (!res.ok) throw new Error(`IMS profile request failed: ${res.status}`);
  const { email } = await res.json();
  if (!email) throw new Error('Email not found in IMS profile response');
  return email;
}

// UMAPI path segments use literal @ — encodeURIComponent turns it into %40 which breaks routing
function umapiSeg(str) {
  return encodeURIComponent(str).replace(/%40/g, '@');
}

// Lists members of REQUIRED_GROUP (paginated) and checks if email is present.
// UMAPI v2 has no single-user GET; the correct endpoint is /users/{org}/{page}/{group}.
async function checkGroupMembership(serviceToken, clientId, orgId, email) {
  const emailLower = email.toLowerCase();
  let page = 0;

  while (true) {
    const url = `https://usermanagement.adobe.io/v2/usermanagement/users/${umapiSeg(orgId)}/${page}/${umapiSeg(REQUIRED_GROUP)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${serviceToken}`,
        'x-api-key': clientId,
      },
    });

    const body = await res.text();

    if (res.status === 429) {
      const retryAfter = parseInt(res.headers.get('Retry-After') || '60', 10);
      return { rateLimited: true, retryAfter, hasAccess: false };
    }
    if (res.status === 404) {
      return { hasAccess: false, note: `Group "${REQUIRED_GROUP}" not found`, email };
    }
    if (!res.ok) {
      throw new Error(`UMAPI request failed: ${res.status} | url: ${url} | body: ${body}`);
    }

    const data = JSON.parse(body);
    const users = Array.isArray(data.users) ? data.users : [];

    const matchedUser = users.find(
      (u) => (u.email || '').toLowerCase() === emailLower
    );
    if (matchedUser) {
      return { hasAccess: true, email, allGroups: matchedUser.groups || [] };
    }

    if (data.lastPage !== false) {
      return { hasAccess: false, note: `User not found in group "${REQUIRED_GROUP}"`, email };
    }

    page++;
  }
}

async function main(params) {
  const { userToken } = params;
  const clientId = params.UMAPI_CLIENT_ID;
  const clientSecret = params.UMAPI_CLIENT_SECRET;
  const orgId = params.UMAPI_ORG_ID;

  if (!userToken) {
    return { statusCode: 400, body: { error: 'Missing userToken', hasAccess: false } };
  }
  if (!clientId || !clientSecret || !orgId) {
    return { statusCode: 500, body: { error: 'Action misconfigured: missing UMAPI credentials', hasAccess: false } };
  }

  try {
    const [serviceToken, email] = await Promise.all([
      getServiceToken(clientId, clientSecret),
      getUserEmail(userToken),
    ]);
    const result = await checkGroupMembership(serviceToken, clientId, orgId, email);
    return { statusCode: 200, body: result };
  } catch (err) {
    return { statusCode: 500, body: { error: err.message, hasAccess: false } };
  }
}

module.exports = { main };
