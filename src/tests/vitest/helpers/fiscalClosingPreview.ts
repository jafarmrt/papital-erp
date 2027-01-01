import { fireEvent, screen, waitFor } from '@testing-library/react';

/** v12: opening the year-closing tab calculates nothing; once the years are read, the user asks for the preview of the year shown */
export async function askClosingPreview(): Promise<void> {
  const button = await screen.findByRole('button', { name: 'محاسبه پیش‌نمایش' }) as HTMLButtonElement;
  await waitFor(() => { if (button.disabled) throw new Error('the years are not read yet'); });
  fireEvent.click(button);
}
