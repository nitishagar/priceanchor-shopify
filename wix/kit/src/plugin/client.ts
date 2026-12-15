import { createClient } from "@wix/sdk";
import { site } from "@wix/site";

export interface SiteClient {
  fetchWithAuth: typeof fetch;
}

interface AccessTokenInjector {
  getAccessTokenInjector: () => unknown;
}

// Builds the Wix site client exactly as Wix's own plugin example does, and
// arms the visitor-token injector so SDK calls carry the shopper's token.
export function createSiteClient(applicationId: string): SiteClient {
  const client = createClient({
    auth: site.auth(),
    host: site.host({ applicationId }),
    modules: {},
  });
  (client.auth as unknown as AccessTokenInjector).getAccessTokenInjector();
  return { fetchWithAuth: client.fetchWithAuth.bind(client) };
}

// Calls our backend with the Wix visitor token attached. Transport failures
// resolve to null (the "no line" signal) instead of rejecting, so plugins
// treat them exactly like an empty response.
export async function authedFetch(
  client: SiteClient,
  url: string,
  init?: RequestInit,
): Promise<Response | null> {
  try {
    return await client.fetchWithAuth(url, init);
  } catch {
    return null;
  }
}
