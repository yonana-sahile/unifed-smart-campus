import { expect, request, test } from '@playwright/test';

const apiBaseUrl = 'http://127.0.0.1:8001';
const instructor = {
  username: process.env.PHASE7_INSTRUCTOR_USERNAME || 'phase7-instructor',
  password: process.env.PHASE7_INSTRUCTOR_PASSWORD || 'Phase7!Instructor2026',
};
const student = {
  username: process.env.PHASE7_STUDENT_USERNAME || 'phase7-student',
  password: process.env.PHASE7_STUDENT_PASSWORD || 'Phase7!Student2026',
};

async function login(page: import('@playwright/test').Page, username: string, password: string) {
  await page.goto('/', { waitUntil: 'commit' });
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[autocomplete="current-password"]').fill(password, { force: true });
  const tokenResponse = page.waitForResponse(
    (response) => response.url().includes('/api/token/') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'SIGN IN TO PORTAL' }).click({ force: true });
  await tokenResponse;
}

async function apiLogin(username: string, password: string) {
  const context = await request.newContext({ baseURL: apiBaseUrl });
  const response = await context.post('/api/token/', { data: { username, password } });
  const body = await response.json();
  await context.dispose();
  return { response, body };
}

test('successful instructor login verifies JWT and dashboard', async ({ page }) => {
  const api = await apiLogin(instructor.username, instructor.password);
  expect(api.response.status()).toBe(200);
  expect(api.body.access).toBeTruthy();

  await login(page, instructor.username, instructor.password);

  await expect(page.getByText('Faculty Academic Management Console')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bulletin & Syllabus' })).toBeVisible();

  const accessToken = await page.evaluate(() => localStorage.getItem('access_token'));
  expect(accessToken).toBeTruthy();

  const apiContext = await request.newContext({
    baseURL: apiBaseUrl,
    extraHTTPHeaders: { Authorization: `Bearer ${accessToken}` },
  });
  const usersResponse = await apiContext.get('/api/users/');
  expect(usersResponse.status()).toBe(200);
  const usersBody = await usersResponse.json();
  const users: Array<{ username: string; role: string }> = usersBody.results ?? usersBody;
  expect(users.some((user) => user.username === instructor.username && user.role === 'INSTRUCTOR')).toBeTruthy();
  await apiContext.dispose();
});

test('invalid instructor login is rejected by API and UI', async ({ page }) => {
  const api = await apiLogin(instructor.username, 'Definitely-Wrong-Password');
  expect(api.response.status()).toBe(401);

  await login(page, instructor.username, 'Definitely-Wrong-Password');

  await expect(page.getByText(/Invalid username\/email or password/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'SIGN IN TO PORTAL' })).toBeVisible();
  await expect(page.getByText('Faculty Academic Management Console')).not.toBeVisible();
});

test('instructor logout removes the session and returns to login', async ({ page }) => {
  await login(page, instructor.username, instructor.password);
  await expect(page.getByText('Faculty Academic Management Console')).toBeVisible();

  await page.getByTitle(/Click to open profile menu/i).click();
  await page.getByRole('button', { name: /Sign Out/ }).click();

  await expect(page.getByRole('button', { name: 'SIGN IN TO PORTAL' })).toBeVisible();

  const remainingTokens = await page.evaluate(() => ({
    user: localStorage.getItem('uscms_current_user'),
    access: localStorage.getItem('access_token'),
    refresh: localStorage.getItem('refresh_token'),
  }));
  expect(remainingTokens).toEqual({ user: null, access: null, refresh: null });

  await page.reload();
  await expect(page.getByRole('button', { name: 'SIGN IN TO PORTAL' })).toBeVisible();
});

test('student cannot access the instructor-only dashboard', async ({ page }) => {
  await login(page, student.username, student.password);

  await expect(page.locator('#student_dashboard_main')).toBeVisible();
  await expect(page.getByText('Faculty Academic Management Console')).not.toBeVisible();

  const api = await apiLogin(student.username, student.password);
  expect(api.response.status()).toBe(200);
  expect(api.body.access).toBeTruthy();

  const apiContext = await request.newContext({
    baseURL: apiBaseUrl,
    extraHTTPHeaders: { Authorization: `Bearer ${api.body.access}` },
  });

  const usersResponse = await apiContext.get('/api/users/');
  expect(usersResponse.status()).toBe(200);
  const usersBody = await usersResponse.json();
  const users: Array<{ username: string; role: string }> = usersBody.results ?? usersBody;
  expect(users.some((user) => user.username === student.username && user.role === 'STUDENT')).toBeTruthy();
  await apiContext.dispose();
});
