'use strict';
document.getElementById('setup').addEventListener('submit', async event => {
  event.preventDefault();
  const button = document.querySelector('button');
  const error = document.getElementById('error');
  button.disabled = true;
  error.textContent = '';
  try {
    const result = await window.assetHaloSetup.configure(document.getElementById('server').value);
    if (!result.ok) { error.textContent = result.error; button.disabled = false; }
  } catch { error.textContent = 'Setup could not save your server address. Try again.'; button.disabled = false; }
});
