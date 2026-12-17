import { expect, test } from 'vitest';
import { tabMode } from '../src/components/ui/TabBar';

test('picks the richest tab row that fits', () => {
  expect(tabMode(1232, 1163, 480)).toBe('full');
  // Exactly the room it needs still fits.
  expect(tabMode(1163, 1163, 480)).toBe('full');
  expect(tabMode(1162, 1163, 480)).toBe('compact');
  expect(tabMode(480, 1163, 480)).toBe('compact');
  expect(tabMode(479, 1163, 480)).toBe('menu');
  // Nothing measured yet (no room at all): the menu is the safe form.
  expect(tabMode(0, 1163, 480)).toBe('menu');
});
