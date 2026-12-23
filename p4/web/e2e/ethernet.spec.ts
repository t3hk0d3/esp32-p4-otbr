import { expect, type Locator, type Page, test } from '@playwright/test';
import { consoleErrors } from './board';

// The Ethernet page's networks against the preview's recording (one untagged network that carries everything): add
// a second network, share the roles out in the matrix, break and fix a rule, review and apply. PUT /device/network
// is stubbed and answers as the board does for a trial.

const WIDTHS = [
  { name: '1280 px', size: { width: 1280, height: 800 } },
  { name: '375 px', size: { width: 375, height: 812 } },
];
const ROLES = ['admin', 'thread-mgmt', 'thread-backbone', 'rcp-proxy', 'usb-ip', 'zigbee'];

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Records the PUT bodies of /device/network and answers each with a trial. */
async function stubPut(page: Page): Promise<unknown[]> {
  const bodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === '/device/network',
    (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      bodies.push(JSON.parse(route.request().postData() ?? 'null'));
      return route.fulfill({ json: { status: 'trial' } });
    },
  );
  return bodies;
}

/**
 * Issue 83 from the recording's one network: a second network on VLAN 20 with the Thread backbone, and the editor of
 * the untagged network open.
 */
async function issue83(section: Locator) {
  await section.getByRole('button', { name: 'Add network' }).click();
  await section
    .getByRole('region', { name: 'New network' })
    .getByLabel('VLAN ID (1–4094)')
    .fill('20');
  const matrix = section.getByRole('region', { name: 'What each network carries' });
  await matrix.getByLabel('Thread backbone on VLAN 20').check();
  const untagged = section.getByRole('region', { name: 'Untagged', exact: true });
  await untagged.getByRole('button', { name: 'Edit' }).click();
  const vlan20 = section.getByRole('region', { name: 'VLAN 20', exact: true });
  return { matrix, untagged, vlan20 };
}

/** One choice of a network's "IPv6" control. */
const ipv6 = (card: Locator, name: string) =>
  card.getByRole('group', { name: 'IPv6' }).getByRole('button', { name, exact: true });

/** The Networks section with its fold open (on a phone the first section starts open). */
async function networks(page: Page): Promise<Locator> {
  await page.goto('/ui/ethernet');
  const section = page.locator('main #networks');
  await expect(section.getByRole('region', { name: 'Untagged' })).toContainText('Link up');
  return section;
}

for (const { name, size } of WIDTHS) {
  test.describe(`Ethernet networks at ${name}`, () => {
    test.use({ viewport: size });

    test.describe('On one network', () => {
      test('one card carries everything; no matrix', async ({ page }) => {
        const errors = consoleErrors(page);
        const section = await networks(page);
        await expect(section.getByRole('region', { name: 'Untagged' })).toContainText(
          'Carries everything',
        );
        await expect(
          section.getByRole('region', { name: 'What each network carries' }),
        ).toHaveCount(0);
        await expect(section.getByRole('button', { name: 'Add network' })).toBeEnabled();
        expect(errors).toEqual([]);
      });
    });

    test.describe('On a second network for the Thread backbone (issue 83)', () => {
      test('a broken rule blocks the review until fixed; Apply sends the new shape', async ({
        page,
      }) => {
        const errors = consoleErrors(page);
        const bodies = await stubPut(page);
        const section = await networks(page);
        await section.getByRole('button', { name: 'Add network' }).click();
        await section
          .getByRole('region', { name: 'New network' })
          .getByLabel('VLAN ID (1–4094)')
          .fill('20');
        const matrix = section.getByRole('region', { name: 'What each network carries' });
        await matrix.getByLabel('Thread backbone on VLAN 20').check();
        await expect(matrix.getByLabel('Thread backbone on Untagged')).not.toBeChecked();
        expect(await sideways(page)).toBeLessThanOrEqual(0);

        await matrix.getByLabel('Admin on Untagged').uncheck();
        await expect(section.getByTestId('global-errors')).toHaveText('No network carries Admin.');
        await expect(section.getByRole('button', { name: 'Review changes' })).toBeDisabled();
        await matrix.getByLabel('Admin on Untagged').check();
        await expect(section.getByTestId('global-errors')).toHaveCount(0);

        await section.getByRole('button', { name: 'Review changes' }).click();
        const review = section.getByRole('region', { name: 'Review and apply' });
        await expect(review.getByRole('row', { name: /^Thread backbone/ })).toContainText(
          'UntaggedVLAN 20',
        );
        await expect(review.getByTestId('review-warnings')).toContainText(
          'Thread devices and the Matter server must reach VLAN 20 after this.',
        );
        const apply = review.getByRole('button', { name: 'Apply and reboot' });
        await expect(apply).toBeDisabled();
        await review.getByRole('checkbox').check();
        await apply.click();
        await expect.poll(() => bodies.length).toBe(1);
        // The preview's board never reboots, so the wait may end at once with "Back".
        await expect(section.getByTestId('net-message')).toHaveText(/^(Saved as a trial|Back)/);
        expect(bodies).toEqual([
          {
            vlans: [
              {
                vlan: 0,
                ipv4: { dhcp: true },
                roles: ROLES.filter((r) => r !== 'thread-backbone'),
              },
              { vlan: 20, ipv4: { dhcp: true }, roles: ['thread-backbone'] },
            ],
            trel: true,
          },
        ]);
        expect(errors).toEqual([]);
      });

      test('IPv6 per network: Static, a bad address and Off; the backbone stays automatic', async ({
        page,
      }) => {
        const errors = consoleErrors(page);
        const bodies = await stubPut(page);
        const section = await networks(page);
        const { matrix, untagged, vlan20 } = await issue83(section);
        const review = section.getByRole('region', { name: 'Review and apply' });
        const reviewButton = section.getByRole('button', { name: 'Review changes' });

        for (const name of ['Static', 'Off']) {
          await expect(ipv6(vlan20, name)).toHaveAttribute('aria-disabled', 'true');
          await expect(ipv6(vlan20, name)).toHaveAccessibleDescription(
            /always uses automatic IPv6/,
          );
        }
        await ipv6(vlan20, 'Off').focus();
        await expect(ipv6(vlan20, 'Off')).toBeFocused();
        await page.keyboard.press('Space');
        await expect(ipv6(vlan20, 'Automatic (SLAAC + RDNSS)')).toHaveAttribute(
          'aria-pressed',
          'true',
        );

        await ipv6(untagged, 'Static').click();
        const address = untagged.getByLabel('IPv6 address');
        await address.fill('fe80::1');
        await expect(untagged.getByRole('alert')).toContainText(
          'IPv6 address: use a global or unique-local address',
        );
        await expect(reviewButton).toBeDisabled();
        await expect(review).toHaveCount(0);

        await address.fill('fd00:20::5');
        await expect(untagged.getByRole('alert')).toHaveCount(0);
        expect(await sideways(page)).toBeLessThanOrEqual(0);
        if (size.width === 375) {
          // The three choices do not fit in one line of a phone: they wrap.
          const top = async (choice: string) => (await ipv6(untagged, choice).boundingBox())?.y;
          expect(await top('Off')).toBeGreaterThan((await top('Automatic (SLAAC + RDNSS)')) ?? 0);
        }

        await matrix.getByLabel('Thread backbone on Untagged').check();
        await expect(untagged.getByRole('alert')).toContainText(
          'IPv6: the Thread backbone needs automatic IPv6.',
        );
        await expect(reviewButton).toBeDisabled();
        await matrix.getByLabel('Thread backbone on VLAN 20').check();
        await expect(untagged.getByRole('alert')).toHaveCount(0);

        await reviewButton.click();
        await expect(review.getByRole('row', { name: /^Untagged IPv6/ })).toContainText(
          'Automatic (SLAAC + RDNSS)Static fd00:20::5',
        );
        await review.getByRole('checkbox').check();
        await review.getByRole('button', { name: 'Apply and reboot' }).click();
        await expect.poll(() => bodies.length).toBe(1);
        await expect(section.getByTestId('net-message')).toHaveText(/^(Saved as a trial|Back)/);
        expect(bodies).toEqual([
          {
            vlans: [
              {
                vlan: 0,
                ipv4: { dhcp: true },
                ipv6: { mode: 'static', addr: 'fd00:20::5' },
                roles: ROLES.filter((r) => r !== 'thread-backbone'),
              },
              { vlan: 20, ipv4: { dhcp: true }, roles: ['thread-backbone'] },
            ],
            trel: true,
          },
        ]);
        expect(errors).toEqual([]);
      });

      test('IPv6 Off is warned about; removing the other network makes it automatic', async ({
        page,
      }) => {
        const errors = consoleErrors(page);
        const section = await networks(page);
        const { untagged, vlan20 } = await issue83(section);
        await ipv6(untagged, 'Off').click();
        await section.getByRole('button', { name: 'Review changes' }).click();
        const review = section.getByRole('region', { name: 'Review and apply' });
        await expect(review.getByTestId('review-warnings')).toContainText(
          'Untagged will have no IPv6',
        );
        await review.getByRole('button', { name: 'Back to editing' }).click();

        await vlan20.getByRole('button', { name: 'Remove' }).click();
        await untagged.getByRole('button', { name: 'Edit' }).click();
        await expect(untagged).toContainText('IPv6 is automatic.');
        // Nothing is left to apply: the one network is automatic again.
        await expect(section.getByTestId('action-bar')).toHaveCount(0);
        expect(errors).toEqual([]);
      });
    });
  });
}
