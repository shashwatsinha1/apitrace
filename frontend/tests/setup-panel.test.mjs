import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router'
import { createServer } from 'vite'

test('collapsed setup panel hides its entire body', async () => {
  const vite = await createServer({
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
  })

  try {
    const { SetupPanel } = await vite.ssrLoadModule('/src/features/overview/SetupPanel.tsx')
    const markup = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(SetupPanel, { projectId: 'test-project' })),
    )
    const start = markup.indexOf('<div id="setup-panel-content" hidden="">')
    assert.notEqual(start, -1, 'collapsed body should have the hidden attribute')

    let depth = 0
    let end = -1
    const divTags = /<div\b[^>]*>|<\/div>/g
    divTags.lastIndex = start
    for (let match = divTags.exec(markup); match; match = divTags.exec(markup)) {
      if (match[0] === '</div>') depth -= 1
      else depth += 1
      if (depth === 0) {
        end = match.index
        break
      }
    }

    assert.notEqual(end, -1, 'hidden body should have a matching closing div')
    const hiddenBody = markup.slice(start, end)
    assert.match(hiddenBody, /Create an API key for this project\./)
    assert.match(hiddenBody, /Express integration/)
    assert.match(hiddenBody, /Check connection/)
    assert.match(markup, /Open setup/)
    assert.match(markup, /Setup steps and connection check are hidden\./)
  } finally {
    await vite.close()
  }
})
