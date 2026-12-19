import { expect, test } from "@playwright/test";

const now = Math.floor(Date.now() / 1000);
const userId = "00000000-0000-0000-0000-000000000001";
const email = "preview@example.test";
const base64Url = (value: Record<string, unknown>) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const accessToken = [
  base64Url({ alg: "HS256", typ: "JWT" }),
  base64Url({
    sub: userId,
    aud: "authenticated",
    email,
    exp: now + 3600,
    iat: now,
  }),
  "preview-signature",
].join(".");

test("shows retry and sign-out when the API profile lookup fails after login", async ({ page }) => {
  let profileLookups = 0;
  const timestamp = new Date().toISOString();

  await page.route("**/auth/v1/token**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: accessToken,
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "preview-refresh-token",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email,
          email_confirmed_at: timestamp,
          phone: "",
          app_metadata: { provider: "email", providers: ["email"] },
          user_metadata: {},
          identities: [],
          created_at: timestamp,
          updated_at: timestamp,
          is_anonymous: false,
        },
      }),
    });
  });

  await page.route("**/auth/v1/logout**", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/users/me", async (route) => {
    profileLookups += 1;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ detail: "Unable to validate access token" }),
    });
  });

  await page.goto("/");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill("demo-password");
  await page.getByRole("button", { name: "Sign In" }).click();

  const accountError = page
    .locator('div[role="alert"]')
    .filter({ hasText: "You're signed in, but your VSafe profile did not load." });
  await expect(accountError).toContainText("You're signed in, but your VSafe profile did not load.");
  await expect(accountError).toContainText("Unable to validate access token");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(profileLookups).toBe(1);

  await page.getByRole("button", { name: "Retry" }).click();
  await expect(accountError).toBeVisible();
  expect(profileLookups).toBe(2);

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(accountError).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
});

test("shares the Supabase session with workspace controls", async ({ page }) => {
  const timestamp = new Date().toISOString();

  await page.route("**/auth/v1/token**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        access_token: accessToken,
        token_type: "bearer",
        expires_in: 3600,
        refresh_token: "preview-refresh-token",
        user: {
          id: userId,
          aud: "authenticated",
          role: "authenticated",
          email,
          email_confirmed_at: timestamp,
          phone: "",
          app_metadata: { provider: "email", providers: ["email"] },
          user_metadata: {},
          identities: [],
          created_at: timestamp,
          updated_at: timestamp,
          is_anonymous: false,
        },
      }),
    });
  });

  await page.route("**/auth/v1/logout**", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "[]" })
  );
  await page.route("**/api/safety-map/reports*", (route) => {
    const condition = new URL(route.request().url()).searchParams.get("condition");
    const items = condition === "working" ? [] : [{
      id: "00000000-0000-0000-0000-000000000002",
      reporter_id: userId,
      latitude: 12.9716,
      longitude: 77.5946,
      condition: "broken",
      provenance: "community_submitted",
      description: "Streetlight is broken",
      photo_storage_path: null,
      verified_by: null,
      verified_at: null,
      resolved_at: null,
      created_at: timestamp,
      updated_at: timestamp,
    }];
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items,
        total: items.length,
        page: 1,
        page_size: 50,
        total_pages: items.length ? 1 : 0,
      }),
    });
  });
  await page.route("**/api/incidents/active", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "null" })
  );
  await page.route("**/api/users/me", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        id: userId,
        supabase_user_id: userId,
        email,
        full_name: "Preview User",
        role: "user",
        profile_completed: true,
        created_at: timestamp,
      }),
    })
  );

  await page.goto("/");
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill("demo-password");
  await page.getByRole("button", { name: "Sign In" }).click();

  const signOutButton = page.getByRole("button", { name: "Sign Out", exact: true });
  await expect(signOutButton).toBeVisible();
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const headerBox = await page.locator("header").boundingBox();
    const workspaceTabBox = await page.getByRole("tab", { name: "Companion & SOS" }).boundingBox();
    expect(headerBox).not.toBeNull();
    expect(workspaceTabBox).not.toBeNull();
    if (!headerBox || !workspaceTabBox) throw new Error("Dashboard navigation should be measurable");
    expect(workspaceTabBox.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
  }

  await page.route("https://*.tile.openstreetmap.org/**", (route) => route.abort());
  await page.getByRole("tab", { name: "Safety Map & Streetlights" }).click();
  const mapTile = page.locator(".leaflet-container img.leaflet-tile").first();
  await expect(mapTile).toBeAttached();
  await expect.poll(() => mapTile.evaluate((tile) => getComputedStyle(tile).position)).toBe("absolute");
  await expect(page.locator(".leaflet-marker-icon")).toHaveCount(1);
  const conditionFilter = page.getByRole("combobox", { name: "Filter by streetlight condition" });
  await conditionFilter.selectOption("working");
  await expect(page.locator(".leaflet-marker-icon")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Reports (0)" })).toBeVisible();
  await conditionFilter.selectOption("");
  await expect(page.locator(".leaflet-marker-icon")).toHaveCount(1);
  await page.locator(".leaflet-container").click({ position: { x: 320, y: 200 } });
  const reportDialog = page.getByRole("heading", { name: "Report Streetlight" });
  await expect(reportDialog).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(reportDialog).toHaveCount(0);

  await signOutButton.click();
  await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
});
