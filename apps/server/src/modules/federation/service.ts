/**
 * Federation spike (Phase 22): opt-in ActivityPub basics. WebFinger,
 * actor documents with per-user RSA keys, an inbox that verifies
 * HTTP-signed deliveries and journals them, Follow/Undo/Accept handling,
 * and outbound signed follows. Content mirroring is out of scope for the
 * spike; federation stays disabled until federation_enabled is true.
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import {
  AP_CONTENT_TYPE,
  type SecretVault,
  conflictError,
  forbiddenError,
  notFoundError,
  signHttpRequest,
  unauthenticatedError,
  validationError,
  verifyHttpRequest,
  type DbPool,
} from '@nume/core';

export type FetchDocFn = (url: string) => Promise<Record<string, unknown> | null>;
export type PostJsonFn = (url: string, body: string, headers: Record<string, string>) => Promise<{ ok: boolean; status: number }>;

async function defaultFetchDoc(url: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await globalThis.fetch(url, { headers: { Accept: AP_CONTENT_TYPE }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function defaultPostJson(url: string, body: string, headers: Record<string, string>): Promise<{ ok: boolean; status: number }> {
  try {
    const res = await globalThis.fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(10000) });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export interface FederationServiceOptions {
  publicBaseUrl: string;
  /** Phase 23: private keys are sealed at rest when a vault is provided. */
  vault?: SecretVault;
  fetchDoc?: FetchDocFn;
  postJson?: PostJsonFn;
}

export function createFederationService(pool: DbPool, options: FederationServiceOptions) {
  const baseUrl = options.publicBaseUrl.replace(/\/+$/, '');
  const localDomain = new URL(baseUrl).host;
  const fetchDoc = options.fetchDoc ?? defaultFetchDoc;
  const postJson = options.postJson ?? defaultPostJson;

  async function configFlag(key: string, fallback: boolean): Promise<boolean> {
    const res = await pool.query<{ value: boolean }>('SELECT value FROM platform_config WHERE key = $1', [key]);
    if (res.rows.length === 0) return fallback;
    return res.rows[0].value === true;
  }

  function actorUri(username: string): string {
    return baseUrl + '/api/v1/ap/users/' + encodeURIComponent(username);
  }

  async function getLocalUser(username: string) {
    const res = await pool.query<{ id: string; username: string; display_name: string | null }>(
      "SELECT u.id, u.username::text AS username, p.display_name FROM users u JOIN profiles p ON p.user_id = u.id " +
        "WHERE u.username = $1 AND u.status = 'active' LIMIT 1",
      [username],
    );
    return res.rows[0] ?? null;
  }

  async function ensureKeyPair(userId: string): Promise<string> {
    const existing = await pool.query<{ public_key_pem: string }>('SELECT public_key_pem FROM actor_keys WHERE user_id = $1', [userId]);
    if (existing.rows[0]) return existing.rows[0].public_key_pem;
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const priv = options.vault ? options.vault.seal(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()) : privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    await pool.query(
      'INSERT INTO actor_keys (user_id, public_key_pem, private_key_pem) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO NOTHING',
      [userId, pub, priv],
    );
    const after = await pool.query<{ public_key_pem: string }>('SELECT public_key_pem FROM actor_keys WHERE user_id = $1', [userId]);
    return after.rows[0]!.public_key_pem;
  }

  async function ensurePrivateKey(userId: string): Promise<string> {
    await ensureKeyPair(userId);
    const res = await pool.query<{ private_key_pem: string }>('SELECT private_key_pem FROM actor_keys WHERE user_id = $1', [userId]);
    const stored = res.rows[0]!.private_key_pem;
    const vault = options.vault;
    if (!vault) return stored;
    if (vault.isSealed(stored)) return vault.open(stored);
    // Legacy plaintext key: open path stays working, seal it lazily.
    await pool.query('UPDATE actor_keys SET private_key_pem = $2 WHERE user_id = $1', [userId, vault.seal(stored)]);
    return stored;
  }

  async function resolveActorKey(uri: string): Promise<string> {
    const known = await pool.query<{ public_key_pem: string }>(
      "SELECT public_key_pem FROM remote_actors WHERE uri = $1 AND status = 'active'",
      [uri],
    );
    if (known.rows[0]?.public_key_pem) return known.rows[0].public_key_pem;
    const doc = await fetchDoc(uri);
    const key = doc && doc.publicKey && typeof doc.publicKey === 'object'
      ? String((doc.publicKey as Record<string, unknown>).publicKeyPem ?? '')
      : '';
    if (!key) throw unauthenticatedError('Unknown remote actor key: ' + uri);
    let inboxUrl: string | null = null;
    if (doc && typeof doc.inbox === 'string') inboxUrl = doc.inbox;
    await pool.query(
      'INSERT INTO remote_actors (uri, domain, inbox_url, public_key_pem) VALUES ($1, $2, $3, $4) ' +
        'ON CONFLICT (uri) DO UPDATE SET public_key_pem = EXCLUDED.public_key_pem, updated_at = now()',
      [uri, new URL(uri).hostname, inboxUrl, key],
    );
    return key;
  }

  return {
    isEnabled: () => configFlag('federation_enabled', false),
    requiresSignatures: () => configFlag('federation_require_signatures', true),
    localDomain: () => localDomain,

    async webfinger(resource: string) {
      const match = /^(?:acct:)?([^@]+)@(.+)$/.exec(resource.trim().toLowerCase());
      if (!match) return null;
      const name = match[1]!;
      if (match[2] !== localDomain.toLowerCase()) return null;
      const user = await getLocalUser(name);
      if (!user) return null;
      return {
        subject: 'acct:' + user.username + '@' + localDomain,
        links: [{ rel: 'self', type: AP_CONTENT_TYPE, href: actorUri(user.username) }],
      };
    },

    async getActor(username: string) {
      const user = await getLocalUser(username);
      if (!user) return null;
      const publicKeyPem = await ensureKeyPair(user.id);
      const id = actorUri(user.username);
      return {
        '@context': ['https://www.w3.org/ns/activitystreams', 'https://w3id.org/security/v1'],
        id,
        type: 'Person',
        preferredUsername: user.username,
        name: user.display_name ?? user.username,
        inbox: id + '/inbox',
        outbox: id + '/outbox',
        publicKey: { id: id + '#main-key', owner: id, publicKeyPem },
      };
    },

    async getOutbox(username: string) {
      const user = await getLocalUser(username);
      if (!user) return null;
      return {
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: actorUri(user.username) + '/outbox',
        type: 'OrderedCollection',
        totalItems: 0,
        orderedItems: [],
      };
    },

    async verifyInboxPost(
      username: string,
      input: { method: string; path: string; headers: Record<string, string | undefined>; body: string },
    ) {
      const user = await getLocalUser(username);
      if (!user) throw notFoundError('Actor not found');
      const header = input.headers['signature'];
      if (!header) {
        if (await configFlag('federation_require_signatures', true)) {
          throw unauthenticatedError('HTTP signature required');
        }
        return { verified: false as const, actorUri: null as string | null };
      }
      const keyIdMatch = /keyId="([^"]+)"/.exec(header);
      if (!keyIdMatch) throw unauthenticatedError('Malformed signature header');
      const actorUriFromKey = keyIdMatch[1]!.split('#')[0]!;
      const publicKeyPem = await resolveActorKey(actorUriFromKey);
      const verdict = verifyHttpRequest({
        method: input.method,
        path: input.path,
        headers: input.headers,
        body: input.body,
        publicKeyPem,
      });
      if (!verdict.valid) throw unauthenticatedError('Invalid HTTP signature: ' + (verdict.reason ?? 'unknown'));
      return { verified: true as const, actorUri: actorUriFromKey };
    },

    async receiveActivity(username: string, signedActorUri: string | null, activity: Record<string, unknown>) {
      const user = await getLocalUser(username);
      if (!user) throw notFoundError('Actor not found');
      const type = String(activity.type ?? '');
      const activityUri = typeof activity.id === 'string' ? activity.id : null;
      const actor = typeof activity.actor === 'string' ? activity.actor : null;
      if (signedActorUri && actor && actor !== signedActorUri) {
        throw conflictError('Activity actor does not match the signed key');
      }
      const ins = await pool.query<{ id: string }>(
        'INSERT INTO federation_inbox (activity_uri, actor_uri, type, payload) VALUES ($1, $2, $3, $4::jsonb) ' +
          'ON CONFLICT (activity_uri) DO NOTHING RETURNING id',
        [activityUri, signedActorUri ?? actor ?? 'unknown', type, JSON.stringify(activity)],
      );
      if (ins.rows.length === 0) return { duplicate: true as const, type };
      const inboxId = ins.rows[0]!.id;
      const markProcessed = (err: string | null) =>
        pool.query('UPDATE federation_inbox SET processed = true, processed_at = now(), error = $2 WHERE id = $1', [inboxId, err]);
      try {
        let handled = true;
        if (type === 'Follow' && actor) {
          if (activity.object !== actorUri(user.username)) throw validationError('Follow object must be the local actor');
          await pool.query(
            "INSERT INTO federation_follows (direction, user_id, actor_uri, status, activity_uri) VALUES ('inbound', $1, $2, 'accepted', $3) " +
              'ON CONFLICT (activity_uri) DO NOTHING',
            [user.id, actor, activityUri],
          );
          const remoteDoc = await fetchDoc(actor);
          const inbox = remoteDoc && typeof remoteDoc.inbox === 'string' ? remoteDoc.inbox : null;
          if (inbox) {
            const accept = {
              '@context': 'https://www.w3.org/ns/activitystreams',
              id: actorUri(user.username) + '/activities/' + randomUUID(),
              type: 'Accept',
              actor: actorUri(user.username),
              object: activity,
            };
            const body = JSON.stringify(accept);
            const signed = signHttpRequest({
              method: 'POST',
              url: inbox,
              body,
              keyId: actorUri(user.username) + '#main-key',
              privateKeyPem: await ensurePrivateKey(user.id),
            });
            // Accept dispatch failure never fails ingest (at-least-once remote retry).
            await postJson(inbox, body, signed);
          }
        } else if (type === 'Undo' && actor) {
          const obj = activity.object;
          const objType = typeof obj === 'object' && obj !== null ? String((obj as Record<string, unknown>).type ?? '') : '';
          if (objType === 'Follow') {
            await pool.query("DELETE FROM federation_follows WHERE direction = 'inbound' AND user_id = $1 AND actor_uri = $2", [
              user.id,
              actor,
            ]);
          }
        } else if (type === 'Accept' && actor) {
          const obj = activity.object;
          const objId =
            typeof obj === 'string'
              ? obj
              : typeof obj === 'object' && obj !== null
                ? String((obj as Record<string, unknown>).id ?? '')
                : '';
          if (objId) {
            await pool.query(
              "UPDATE federation_follows SET status = 'accepted', updated_at = now() WHERE direction = 'outbound' AND user_id = $1 AND activity_uri = $2",
              [user.id, objId],
            );
          }
        } else if ((type === 'Create' || type === 'Delete') && actor) {
          const obj = activity.object;
          const objUri =
            typeof obj === 'string'
              ? obj
              : typeof obj === 'object' && obj !== null
                ? String((obj as Record<string, unknown>).id ?? '')
                : '';
          if (type === 'Create') {
            const note = typeof obj === 'object' && obj !== null ? (obj as Record<string, unknown>) : null;
            if (note && String(note.type ?? '') === 'Note') {
              const rawContent = typeof note.content === 'string' ? note.content : '';
              const text = rawContent
                .replace(/<[^>]*>/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 5000);
              await pool.query(
                'INSERT INTO remote_objects (uri, actor_uri, content_text, content_raw, published_at) ' +
                  'VALUES ($1, $2, $3, $4::jsonb, COALESCE($5::timestamptz, now())) ON CONFLICT (uri) DO NOTHING',
                [
                  objUri || 'urn:nume:unidentified:' + randomUUID(),
                  actor,
                  text,
                  JSON.stringify(note),
                  typeof note.published === 'string' ? note.published : null,
                ],
              );
            }
          } else if (objUri) {
            await pool.query('DELETE FROM remote_objects WHERE uri = $1 AND actor_uri = $2', [objUri, actor]);
          }
        } else {
          handled = false;
        }
        await markProcessed(handled ? null : 'unhandled_type');
        return { duplicate: false as const, type, handled };
      } catch (err) {
        await pool.query('UPDATE federation_inbox SET error = $2 WHERE id = $1', [inboxId, String(err).slice(0, 500)]);
        throw err;
      }
    },

    async followRemote(userId: string, targetUri: string) {
      if (!(await configFlag('federation_enabled', false))) {
        throw forbiddenError('Federation is disabled on this server');
      }
      if (!/^https:\/\//.test(targetUri) && !/^http:\/\/localhost/.test(targetUri)) {
        throw validationError('actorUri must be an https:// URL');
      }
      const me = await pool.query<{ username: string }>('SELECT username::text AS username FROM users WHERE id = $1', [userId]);
      const meRow = me.rows[0];
      if (!meRow) throw notFoundError('User not found');
      const doc = await fetchDoc(targetUri);
      const inbox = doc && typeof doc.inbox === 'string' ? doc.inbox : null;
      if (!inbox) throw validationError('Remote actor could not be resolved: ' + targetUri);
      const remoteKey = doc && doc.publicKey && typeof doc.publicKey === 'object'
        ? String((doc.publicKey as Record<string, unknown>).publicKeyPem ?? '')
        : '';
      await pool.query(
        'INSERT INTO remote_actors (uri, domain, inbox_url, public_key_pem) VALUES ($1, $2, $3, $4) ' +
          'ON CONFLICT (uri) DO UPDATE SET inbox_url = EXCLUDED.inbox_url, updated_at = now()',
        [targetUri, new URL(targetUri).hostname, inbox, remoteKey || null],
      );
      const localActor = actorUri(meRow.username);
      const activityUri = baseUrl + '/activities/' + randomUUID();
      const follow = {
        '@context': 'https://www.w3.org/ns/activitystreams',
        id: activityUri,
        type: 'Follow',
        actor: localActor,
        object: targetUri,
      };
      const body = JSON.stringify(follow);
      const signed = signHttpRequest({
        method: 'POST',
        url: inbox,
        body,
        keyId: localActor + '#main-key',
        privateKeyPem: await ensurePrivateKey(userId),
      });
      const delivered = await postJson(inbox, body, signed);
      await pool.query(
        "INSERT INTO federation_follows (direction, user_id, actor_id, actor_uri, status, activity_uri) " +
          "VALUES ('outbound', $1, (SELECT id FROM remote_actors WHERE uri = $2), $2, 'pending', $3) " +
          'ON CONFLICT (activity_uri) DO NOTHING',
        [userId, targetUri, activityUri],
      );
      return { followUri: activityUri, delivered: delivered.ok, status: 'pending' as const };
    },

    /** Read-only mirror of federated notes (Phase 24). */
    async remoteTimeline(limit = 50) {
      const res = await pool.query<{
        uri: string;
        content_text: string;
        published_at: Date;
        actor_uri: string;
        name: string | null;
        handle: string | null;
      }>(
        'SELECT ro.uri, ro.content_text, ro.published_at, ro.actor_uri, ra.name, ra.handle FROM remote_objects ro ' +
          'LEFT JOIN remote_actors ra ON ra.uri = ro.actor_uri ORDER BY ro.published_at DESC LIMIT $1',
        [Math.min(Math.max(limit, 1), 100)],
      );
      return {
        items: res.rows.map((r) => ({
          uri: r.uri,
          actorUri: r.actor_uri,
          actorName: r.name,
          actorHandle: r.handle,
          content: r.content_text,
          publishedAt: r.published_at,
        })),
      };
    },

    async listFollows(userId: string) {
      const res = await pool.query<{ direction: string; actor_uri: string; status: string; created_at: Date }>(
        'SELECT direction, actor_uri, status, created_at FROM federation_follows WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
        [userId],
      );
      return {
        inbound: res.rows.filter((r) => r.direction === 'inbound').map((r) => ({ actorUri: r.actor_uri, status: r.status, createdAt: r.created_at })),
        outbound: res.rows.filter((r) => r.direction === 'outbound').map((r) => ({ actorUri: r.actor_uri, status: r.status, createdAt: r.created_at })),
      };
    },
  };
}

export type FederationService = ReturnType<typeof createFederationService>;
