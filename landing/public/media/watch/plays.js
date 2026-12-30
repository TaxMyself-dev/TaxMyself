// Count one actual playback start per document, never an unfurl, pause or seek.
const player = document.querySelector('video[data-campaign]');
player?.addEventListener('playing', () => {
  const play = crypto.randomUUID().replaceAll('-', '');
  const endpoint = '/watch/' + player.dataset.campaign + '/plays';
  const report = () => fetch(endpoint, {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ play }),
  }).then(response => {
    if (response.status >= 500) throw new Error('Recording unavailable');
  });
  report().catch(() => report().catch(() => {}));
}, { once: true });
