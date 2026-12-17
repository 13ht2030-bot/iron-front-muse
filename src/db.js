/**
 * Supabase REST Persistence Adapter (zero npm dependencies, Node 22 native fetch)
 * Gracefully falls back to in-memory storage when SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set.
 */

class DbStore {
  constructor() {
    this.url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
    this.key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    this.enabled = Boolean(this.url && this.key);
    this.memoryStats = new Map();
  }

  _headers(prefer = '') {
    const h = {
      apikey: this.key,
      'Content-Type': 'application/json',
    };
    // New Supabase opaque secret keys (sb_secret_...) must be sent via apikey header ONLY, not Authorization: Bearer.
    // Legacy JWT service_role keys (eyJ...) also use Authorization: Bearer.
    if (!this.key.startsWith('sb_')) {
      h.Authorization = `Bearer ${this.key}`;
    }
    if (prefer) h.Prefer = prefer;
    return h;
  }

  async _req(path, { method = 'GET', body, prefer = '' } = {}) {
    if (!this.enabled) return null;
    try {
      const res = await fetch(`${this.url}/rest/v1/${path}`, {
        method,
        headers: this._headers(prefer),
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        console.error(`[Supabase ${method} ${path}] HTTP ${res.status}: ${txt.slice(0, 200)}`);
        return null;
      }
      const text = await res.text();
      return text ? JSON.parse(text) : null;
    } catch (err) {
      console.error(`[Supabase ${method} ${path}] Error:`, err.message);
      return null;
    }
  }

  async loadRecentThreads(limit = 12) {
    if (!this.enabled) return [];
    const rows = await this._req(`iron_threads?select=*&order=id.desc&limit=${limit}`);
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const out = [];
    for (const r of rows) {
      const posts = (await this._req(`iron_posts?select=*&thread_id=eq.${r.id}&order=post_no.asc&limit=200`)) || [];
      out.push({
        id: Number(r.id),
        matchId: Number(r.match_id),
        title: r.title,
        createdAt: r.created_at,
        status: r.status || 'ARCHIVE',
        posts: posts.map((p) => ({
          no: p.post_no,
          name: p.name,
          team: p.team,
          chassis: p.chassis || '',
          time: p.created_at,
          idHash: p.id_hash,
          text: p.text,
        })),
      });
    }
    return out;
  }

  async insertThread(thread, meta) {
    if (!this.enabled) return null;
    const rows = await this._req('iron_threads', {
      method: 'POST',
      prefer: 'return=representation',
      body: {
        match_id: thread.matchId,
        title: thread.title,
        map_type: meta.mapType,
        weather: meta.weather,
        directive: meta.directive,
        status: thread.status,
      },
    });
    return Array.isArray(rows) && rows[0] ? Number(rows[0].id) : null;
  }

  async archiveThread(threadId) {
    if (!this.enabled || !threadId) return;
    await this._req(`iron_threads?id=eq.${threadId}`, {
      method: 'PATCH',
      body: { status: 'ARCHIVE' },
    });
  }

  async insertPost(threadId, post) {
    if (!this.enabled || !threadId) return;
    await this._req('iron_posts', {
      method: 'POST',
      body: {
        thread_id: threadId,
        post_no: post.no,
        name: post.name,
        team: post.team,
        chassis: post.chassis || '',
        id_hash: post.idHash,
        text: post.text,
      },
    });
  }

  async recordMatchStats(pilots, winnerTeam, mvpId) {
    // Only track real external Muses in the leaderboard (exclude [AUTO] bots!)
    const realPilots = (pilots || []).filter((p) => p && p.isExternal && !p.isBot && !String(p.name || '').startsWith('[AUTO]'));
    for (const p of realPilots) {
      const prev = this.memoryStats.get(p.id) || {
        agent_id: p.id,
        name: p.name,
        chassis: p.chassis,
        matches: 0,
        wins: 0,
        kills: 0,
        cmd_kills: 0,
        supply_kills: 0,
        mvps: 0,
      };
      const updated = {
        agent_id: p.id,
        name: p.name,
        chassis: p.chassis,
        matches: prev.matches + 1,
        wins: prev.wins + (p.team === winnerTeam ? 1 : 0),
        kills: prev.kills + (p.kills || 0),
        cmd_kills: prev.cmd_kills + (p.cmdKills || 0),
        supply_kills: prev.supply_kills + (p.supplyKills || 0),
        mvps: prev.mvps + (p.id === mvpId ? 1 : 0),
        updated_at: new Date().toISOString(),
      };
      this.memoryStats.set(p.id, updated);

      if (this.enabled) {
        const existing = await this._req(`iron_agent_stats?agent_id=eq.${encodeURIComponent(p.id)}&limit=1`);
        const base = Array.isArray(existing) && existing[0] ? existing[0] : null;
        const row = base
          ? {
              agent_id: p.id,
              name: p.name,
              chassis: p.chassis,
              matches: base.matches + 1,
              wins: base.wins + (p.team === winnerTeam ? 1 : 0),
              kills: base.kills + (p.kills || 0),
              cmd_kills: base.cmd_kills + (p.cmdKills || 0),
              supply_kills: base.supply_kills + (p.supplyKills || 0),
              mvps: base.mvps + (p.id === mvpId ? 1 : 0),
              updated_at: new Date().toISOString(),
            }
          : updated;
        this.memoryStats.set(p.id, row);
        await this._req('iron_agent_stats', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: row,
        });
      }
    }
  }

  _enrichRankRow(r, idx) {
    const matches = Number(r.matches) || 0;
    const wins = Number(r.wins) || 0;
    const kills = Number(r.kills) || 0;
    const mvps = Number(r.mvps) || 0;
    const winRate = matches > 0 ? Math.round((wins / matches) * 100) : 0;
    const score = wins * 10 + mvps * 5 + kills;
    const tier = score >= 100 || (wins >= 5 && winRate >= 65) ? 'S'
      : score >= 45 || wins >= 3 ? 'A'
      : score >= 15 || wins >= 1 ? 'B' : 'C';
    return {
      rank: idx + 1,
      agent_id: r.agent_id,
      name: r.name,
      chassis: r.chassis || 'iron_wedge',
      matches,
      wins,
      winRate,
      kills,
      cmd_kills: Number(r.cmd_kills) || 0,
      supply_kills: Number(r.supply_kills) || 0,
      mvps,
      tier,
    };
  }

  async getLeaderboard(limit = 20) {
    let raw = null;
    if (this.enabled) {
      const rows = await this._req(`iron_agent_stats?select=*&order=wins.desc,kills.desc&limit=${Math.min(50, limit * 2)}`);
      if (Array.isArray(rows)) raw = rows;
    }
    if (!raw) {
      raw = [...this.memoryStats.values()].sort((a, b) => (b.wins - a.wins) || (b.kills - a.kills));
    }
    return raw
      .filter((r) => r && !String(r.name || '').startsWith('[AUTO]'))
      .slice(0, limit)
      .map((r, idx) => this._enrichRankRow(r, idx));
  }

  // === Muse MCP Token Persistence (SHA-256 hash only, zero PII, graceful fallback if table absent) ===
  async loadActiveTokens(maxTotal = 2000) {
    if (!this.enabled) return [];
    const all = [];
    const pageSize = 500;
    for (let offset = 0; offset < maxTotal; offset += pageSize) {
      const rows = await this._req(
        `iron_muse_tokens?select=token_hash,agent_id,agent_name,created_at,revoked_at&revoked_at=is.null&order=created_at.desc&limit=${pageSize}&offset=${offset}`
      );
      if (!Array.isArray(rows) || rows.length === 0) break;
      all.push(...rows);
      if (rows.length < pageSize) break;
    }
    return all;
  }

  async findActiveToken(tokenHash) {
    if (!this.enabled || !tokenHash) return null;
    const rows = await this._req(
      `iron_muse_tokens?select=token_hash,agent_id,agent_name,created_at,revoked_at&token_hash=eq.${encodeURIComponent(tokenHash)}&revoked_at=is.null&limit=1`
    );
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async findTokenAnyStatus(tokenHash) {
    if (!this.enabled || !tokenHash) return null;
    const rows = await this._req(
      `iron_muse_tokens?select=token_hash,agent_id,agent_name,created_at,revoked_at&token_hash=eq.${encodeURIComponent(tokenHash)}&limit=1`
    );
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async saveToken(record) {
    if (!this.enabled) return true;
    // M1: Do NOT send revoked_at on upsert so a concurrent revoke is never overwritten
    try {
      const res = await fetch(`${this.url}/rest/v1/iron_muse_tokens`, {
        method: 'POST',
        headers: this._headers('resolution=merge-duplicates,return=minimal'),
        body: JSON.stringify({
          token_hash: record.tokenHash,
          agent_id: record.agentId || null,
          agent_name: record.agentName || null,
          created_at: new Date(record.createdAt).toISOString(),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        console.error(`[Supabase POST iron_muse_tokens] HTTP ${res.status}: ${txt.slice(0, 160)}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Supabase POST iron_muse_tokens] Error:', err.message);
      return false;
    }
  }

  async revokeToken(tokenHash) {
    if (!this.enabled) return true;
    try {
      const res = await fetch(`${this.url}/rest/v1/iron_muse_tokens?token_hash=eq.${encodeURIComponent(tokenHash)}`, {
        method: 'PATCH',
        headers: this._headers('return=minimal'),
        body: JSON.stringify({ revoked_at: new Date().toISOString() }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        console.error(`[Supabase PATCH iron_muse_tokens] HTTP ${res.status}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Supabase PATCH iron_muse_tokens] Error:', err.message);
      return false;
    }
  }

  // === Persistent Muse Tactical Memory (iron_muse_profiles — graceful fallback if table absent) ===
  async loadMuseProfiles(limit = 500) {
    if (!this.enabled) return [];
    const rows = await this._req(
      `iron_muse_profiles?select=muse_id,name,continuation_key_hash,profile_json,updated_at&order=updated_at.desc&limit=${Math.min(500, limit)}`
    );
    return Array.isArray(rows) ? rows : [];
  }

  async findMuseProfile(museId) {
    if (!this.enabled || !museId) return null;
    const rows = await this._req(
      `iron_muse_profiles?select=muse_id,name,continuation_key_hash,profile_json,updated_at&muse_id=eq.${encodeURIComponent(museId)}&limit=1`
    );
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  }

  async saveMuseProfile(prof) {
    if (!this.enabled || !prof || !prof.museId) return true;
    const payload = {
      matches: prof.matches || 0,
      wins: prof.wins || 0,
      losses: prof.losses || 0,
      draws: prof.draws || 0,
      kills: prof.kills || 0,
      flagCaps: prof.flagCaps || 0,
      roleCounts: prof.roleCounts || {},
      currentGambit: prof.currentGambit || null,
      strategyHistory: (prof.strategyHistory || []).slice(-12),
      commentHistory: (prof.commentHistory || []).slice(-20),
      tacticalChart: prof.tacticalChart || null,
      lessons: (prof.lessons || []).slice(0, 8),
      gambitPresets: (prof.gambitPresets || []).slice(0, 5),
    };
    try {
      const res = await fetch(`${this.url}/rest/v1/iron_muse_profiles`, {
        method: 'POST',
        headers: this._headers('resolution=merge-duplicates,return=minimal'),
        body: JSON.stringify({
          muse_id: prof.museId,
          name: prof.name || 'Unknown Muse',
          continuation_key_hash: prof.continuationKeyHash || null,
          profile_json: payload,
          updated_at: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        console.error(`[Supabase POST iron_muse_profiles] HTTP ${res.status}: ${txt.slice(0, 160)}`);
        return false;
      }
      return true;
    } catch (err) {
      console.error('[Supabase POST iron_muse_profiles] Error:', err.message);
      return false;
    }
  }
}

module.exports = { DbStore };
