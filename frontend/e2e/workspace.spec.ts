import { DEMO_STRINGS, expect, login, test } from './helpers'

const PAGES = ['/', '/notes', '/tasks/all', '/calendar', '/reminders', '/notifications', '/assistant', '/settings']

test.describe('new user experience', () => {
  test('a brand-new account sees empty states, zeros and no demo content on every page', async ({ page, sb }) => {
    sb.addUser('new@example.test')
    await login(page, 'new@example.test')
    for (const path of PAGES) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
      for (const s of DEMO_STRINGS) await expect(page.getByText(s, { exact: false }), `${path}: ${s}`).toHaveCount(0)
    }
    await page.goto('/')
    await expect(page.getByText('No activities scheduled yet.')).toBeVisible()
    await expect(page.getByText('No notes yet.')).toBeVisible()
    await expect(page.getByText(/not applicable — no tasks in this range/)).toBeVisible()
    await page.goto('/notes')
    await expect(page.getByText('Create your first note.')).toBeVisible()
    await expect(page.getByText('Create your first folder.')).toBeVisible()
    await page.goto('/tasks/all')
    await expect(page.getByText('No tasks yet. Create a new task.')).toBeVisible()
    await page.goto('/reminders')
    await expect(page.getByText(/No reminders yet/)).toBeVisible()
    expect(sb.count('notes') + sb.count('tasks') + sb.count('calendar_events') + sb.count('reminders') + sb.count('folders')).toBe(0)
  })
})

test.describe('persistence in the database', () => {
  test('created records reach the database, survive a reload, and come back even with empty browser storage', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Buy milk')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Meeting notes about launch')
    await page.getByRole('button', { name: 'Save as note' }).click()
    await expect.poll(() => sb.count('tasks', (r) => r.title === 'Buy milk')).toBe(1)
    await expect.poll(() => sb.count('notes')).toBe(1)

    await page.goto('/tasks/all')
    await expect(page.getByText('Buy milk').first()).toBeVisible()
    await page.reload()
    await expect(page.getByText('Buy milk').first()).toBeVisible()

    // The database is the source of truth: wipe every browser copy and reload.
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('mindflow.workspace')) localStorage.removeItem(k) })
    await page.reload()
    await expect(page.getByText('Buy milk').first()).toBeVisible()
    expect(sb.count('tasks', (r) => r.title === 'Buy milk')).toBe(1) // not duplicated, not wiped
  })
  test('rows that already exist in the database are shown after sign-in (loaded, not seeded)', async ({ page, sb }) => {
    const u = sb.addUser('a@example.test')
    sb.rows('tasks').push({ id: '20000000-0000-4000-8000-000000000001', workspace_id: u.workspaceId, title: 'From the database', description: '', status: 'backlog', priority: 'high', due_date: null, due_time: null, timezone: 'Asia/Kolkata', note_id: null, source_block_id: null, source_text: null, created_at: '2026-01-01T00:00:00Z', completed_at: null })
    sb.rows('folders').push({ id: '30000000-0000-4000-8000-000000000001', workspace_id: u.workspaceId, name: 'Real folder', parent_id: null, created_at: '2026-01-01T00:00:00Z' })
    await login(page, 'a@example.test')
    await page.goto('/tasks/all')
    await expect(page.getByText('From the database').first()).toBeVisible()
    await page.goto('/notes')
    await expect(page.getByText('Real folder').first()).toBeVisible()
  })
  test('deleting a record removes it from the database too', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    await login(page, 'a@example.test')
    await page.getByRole('textbox', { name: 'Quick capture' }).fill('Temporary task')
    await page.getByRole('button', { name: 'Add task' }).click()
    await expect.poll(() => sb.count('tasks')).toBe(1)
    await page.goto('/tasks/all')
    await page.getByText('Temporary task').first().click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await page.getByRole('button', { name: 'Delete task', exact: true }).click()
    await expect.poll(() => sb.count('tasks'), { timeout: 15_000 }).toBe(0)
  })
  test('legacy demo records in an old browser copy are cleaned up, user-made records are kept', async ({ page, sb }) => {
    sb.addUser('a@example.test')
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    const mk = (id: string, title: string, revision: number) => ({ id, folderId: null, title, contentJson: doc, plainText: '', tags: [], favorite: false, pinned: false, aiExcluded: false, revision, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', archivedAt: null, deletedAt: null })
    await page.addInitScript((state) => { if (!localStorage.getItem('mindflow.workspace.v1')) localStorage.setItem('mindflow.workspace.v1', JSON.stringify(state)) }, {
      version: 1, folders: [{ id: 'folder-work', name: 'Work', parentId: null, createdAt: '2026-01-01T00:00:00Z' }],
      notes: [mk('note-welcome', 'Welcome to MindFlow AI', 1), mk('note-python', 'Python study plan', 4), mk('40000000-0000-4000-8000-000000000001', 'My real note', 1)],
      tasks: [], events: [], reminders: [], notifications: [], chat: [],
      profile: { name: 'Demo User', email: 'demo@mindflow.local', timezone: 'Asia/Kolkata' },
      settings: { theme: 'system', largeText: false, highContrast: false, reduceMotion: false, aiEnabled: true, aiCloudConsent: false, aiMinimalContext: true },
    })
    await login(page, 'a@example.test')
    await page.goto('/notes')
    await expect(page.getByText('My real note').first()).toBeVisible()
    await expect(page.getByText('Python study plan').first()).toBeVisible() // edited (revision 4): kept
    await expect(page.getByText('Welcome to MindFlow AI')).toHaveCount(0) // untouched fixture: removed
    await expect(page.getByText('Work', { exact: true })).toHaveCount(0)
    await expect.poll(() => sb.count('notes')).toBe(2)
  })
})
