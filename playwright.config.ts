import fs from 'fs'
import path from 'path'
import { defineConfig, devices } from '@playwright/test'

function findCachedChromium(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  }
  const localAppData = process.env.LOCALAPPDATA
  if (!localAppData) return undefined
  const msPlaywrightDir = path.join(localAppData, 'ms-playwright')
  if (!fs.existsSync(msPlaywrightDir)) return undefined

  const dirs = fs
    .readdirSync(msPlaywrightDir)
    .filter((d) => d.startsWith('chromium-'))
    .sort()
    .reverse()

  for (const dir of dirs) {
    const candidate = path.join(msPlaywrightDir, dir, 'chrome-win64', 'chrome.exe')
    if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}

const cachedExecutable = findCachedChromium()

export default defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: {
    timeout: 15_000,
  },
  workers: 1,
  fullyParallel: false,
  retries: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'https://mon-ticket-two.vercel.app',
    trace: 'on-first-retry',
    launchOptions: cachedExecutable
      ? { executablePath: cachedExecutable }
      : undefined,
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-iphone',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
})
