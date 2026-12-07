import { expect, login, test } from './helpers'

test('custom date and time pickers work in the task form and store the right values', async ({ page, sb }) => {
  sb.addUser('p@example.test')
  await login(page, 'p@example.test')
  await page.goto('/tasks/all')
  await page.getByRole('button', { name: 'New task' }).first().click()
  const dlg = page.getByRole('dialog').first()
  await dlg.getByLabel('Title').fill('Picker task')

  // No native date/time inputs remain.
  await expect(dlg.locator('input[type=date], input[type=time]')).toHaveCount(0)

  // Date: open, pick the 15th via keyboard-free click, closes automatically, DD-MM-YYYY shown.
  await dlg.getByRole('button', { name: 'Due date' }).click()
  const cal = page.getByRole('dialog', { name: 'Choose a date' })
  await expect(cal).toBeVisible()
  await cal.getByRole('gridcell', { name: /^15 / }).click()
  await expect(cal).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: 'Due date' })).toHaveText(/^15-\d{2}-\d{4}$/)

  // Clear works.
  await dlg.getByRole('button', { name: 'Due date' }).click()
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(dlg.getByRole('button', { name: 'Due date' })).toHaveText('DD-MM-YYYY')
  await dlg.getByRole('button', { name: 'Due date' }).click()
  await page.getByRole('button', { name: 'Today' }).click()
  await expect(dlg.getByRole('button', { name: 'Due date' })).toHaveText(/^\d{2}-\d{2}-\d{4}$/)


  // Time: type 3:30 pm, OK, closes, shown as 03:30 PM, timezone label visible.
  await dlg.getByRole('button', { name: /Due time/ }).click()
  const tp = page.getByRole('dialog', { name: 'Choose a time' })
  await expect(tp.getByText(/Time zone: /)).toBeVisible()
  await tp.getByLabel('Type a time').fill('99:99')
  await tp.getByRole('button', { name: 'OK' }).click()
  await expect(tp.getByRole('alert')).toBeVisible()
  await tp.getByLabel('Type a time').fill('3:30 pm')
  await tp.getByRole('button', { name: 'OK' }).click()
  await expect(tp).toHaveCount(0)
  await expect(dlg.getByRole('button', { name: /Due time/ })).toHaveText('03:30 PM')

  await dlg.getByRole('button', { name: 'Create task' }).click()
  await expect(page.getByText('Task created successfully.')).toBeVisible()
  await expect.poll(() => sb.count('tasks', (r: any) => r.title === 'Picker task' && String(r.due_time).startsWith('15:30'))).toBe(1)
})

test('date picker keyboard navigation and month/year selection', async ({ page, sb }) => {
  sb.addUser('k@example.test')
  await login(page, 'k@example.test')
  await page.goto('/reminders')
  await page.getByRole('button', { name: /new reminder|add reminder|create reminder/i }).first().click()
  const dlg = page.getByRole('dialog').first()
  await dlg.getByLabel('Date').focus()
  await page.keyboard.press('ArrowDown')
  const cal = page.getByRole('dialog', { name: 'Choose a date' })
  await expect(cal).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('PageDown')
  await page.keyboard.press('Enter')
  await expect(cal).toHaveCount(0)
  await expect(dlg.getByLabel('Date')).toHaveText(/^\d{2}-\d{2}-\d{4}$/)
  await dlg.getByLabel('Date').click()
  await page.getByRole('button', { name: 'Choose year' }).click()
  await page.getByRole('button', { name: '2030' }).click()
  await page.getByRole('button', { name: 'Choose month' }).click()
  await page.getByRole('button', { name: 'Mar' }).click()
  await page.getByRole('gridcell', { name: '10 March 2030' }).click()
  await expect(dlg.getByLabel('Date')).toHaveText('10-03-2030')
  await page.keyboard.press('Escape')
})
