// Quiz, duel and season rankings use the same public account references.
// This list affects competition only. It grants no permissions.
(() => {
  const excluded = new Set([
    'c94d5ce4a1ca0b0899dd574f', // nitr0n
    '7c4690250726bcb399b97a0e'  // nadir
  ]);
  const eligible = id => !excluded.has(id.slice(0,24));
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = eligible;
    return;
  }

  // The public directory uses Firebase UIDs. Resolve each UID once, even
  // when the same player appears in several simultaneous directory updates.
  const refs = new Map(), pending = new Map();
  async function playerRef(uid) {
    if (refs.has(uid)) return refs.get(uid);
    if (!pending.has(uid)) {
      const bytes = new TextEncoder().encode('fizai-duel:' + uid);
      pending.set(uid, crypto.subtle.digest('SHA-256', bytes).then(digest => {
        const ref = Array.from(new Uint8Array(digest,0,12), n => n.toString(16).padStart(2,'0')).join('');
        refs.set(uid,ref);
        return ref;
      }).finally(() => pending.delete(uid)));
    }
    return pending.get(uid);
  }
  window.fizaiStandings = {
    playerRef,
    prepare: players => Promise.all(players.filter(p => !refs.has(p.uid)).map(p => playerRef(p.uid))),
    ranked: players => players.filter(p => refs.has(p.uid) && eligible(refs.get(p.uid)))
  };
})();
