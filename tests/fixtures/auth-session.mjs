export const fixtureUser = {
  id: "40000000-0000-0000-0000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "seller@example.test",
  email_confirmed_at: "2026-09-01T00:00:00Z",
  created_at: "2026-09-01T00:00:00Z",
  app_metadata: { provider: "email", providers: ["email"] },
  user_metadata: { full_name: "Fixture Seller", account_type: "private" },
};
export function fixtureSession(verified = true) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    access_token: `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: fixtureUser.id, aud: "authenticated", exp })}.fixture-signature`,
    refresh_token: "isolated-fixture-only",
    token_type: "bearer",
    expires_at: exp,
    expires_in: 3600,
    user: {
      ...fixtureUser,
      email_confirmed_at: verified ? fixtureUser.email_confirmed_at : null,
    },
  };
}
