// The server's clock as seen from a phone, from ping round trips. A state
// message cannot do this job: it says when the server sent it, not how long it
// took to arrive, so a player on a slow link would see more time left than the
// server gives them. A ping measures the link; the fastest recent round trip
// is the one whose midpoint assumption is least wrong.

export function createClock({ keep = 8 } = {}) {
  const samples = [];
  let last = null;
  return {
    // sent/recv are local Date.now() readings around the ping, server is its stamp on the pong.
    sample({ sent, recv, server }) {
      const rtt = recv - sent;
      if (![sent, recv, server].every(Number.isFinite) || rtt < 0) return;
      last = rtt;
      samples.push({ rtt, offset: server + rtt / 2 - recv });
      if (samples.length > keep) samples.shift();
    },
    offset() {
      if (!samples.length) return null;
      return samples.reduce((best, s) => (s.rtt < best.rtt ? s : best)).offset;
    },
    rtt: () => last,
  };
}
