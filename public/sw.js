/* eslint-disable */

self.addEventListener('fetch', event => {})

self.addEventListener('notificationclick', function (event) {
  event.notification.close()

  // price alerts notifications: back to the site
  let url = self.registration.scope

  if (event.notification.data && event.notification.data.url) {
    url = event.notification.data.url
  }

  event.waitUntil(
    clients
      .matchAll({
        type: 'window'
      })
      .then(function (clientsArr) {
        for (let i = 0; i < clientsArr.length; i++) {
          const client = clientsArr[i]
          if (client.url == url && 'focus' in client) {
            return client.focus()
          }
        }

        if (clients.openWindow) {
          return clients.openWindow(url)
        }
      })
  )
})
