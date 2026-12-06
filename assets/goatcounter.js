(() => {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return

  const collector = new URL('https://stackscout.goatcounter.com/count')
  collector.searchParams.set('p', location.pathname)
  fetch(collector, {
    mode: 'no-cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    keepalive: true,
  }).catch(() => {})
})()
