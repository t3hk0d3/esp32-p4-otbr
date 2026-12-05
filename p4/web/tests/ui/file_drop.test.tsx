import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FileDrop } from '../../src/ui/file_drop';

afterEach(cleanup);

const file = new File(['x'], 'bundle.bin', { type: 'application/octet-stream' });

function drop(target: Element, files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { files } });
  target.dispatchEvent(event);
  return event;
}

describe('FileDrop', () => {
  describe('on render', () => {
    it('has a labelled file input and shows the chosen name', () => {
      render(
        <FileDrop label="Bundle" maxBytes={10} file={file} onFile={() => {}} disabled={false} />,
      );
      expect((screen.getByLabelText('Bundle') as HTMLInputElement).type).toBe('file');
      expect(screen.getByText('bundle.bin')).toBeTruthy();
    });
  });

  describe('on a drop of a file', () => {
    it('calls onFile with it', () => {
      const onFile = vi.fn();
      const { container } = render(
        <FileDrop label="Bundle" maxBytes={10} file={null} onFile={onFile} disabled={false} />,
      );
      const zone = container.querySelector('[data-drop]') as Element;
      drop(zone, [file]);
      expect(onFile).toHaveBeenCalledWith(file);
    });
  });

  describe('on a pick in the file input', () => {
    it('calls onFile with it', () => {
      const onFile = vi.fn();
      render(
        <FileDrop label="Bundle" maxBytes={10} file={null} onFile={onFile} disabled={false} />,
      );
      const input = screen.getByLabelText('Bundle') as HTMLInputElement;
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      fireEvent.change(input);
      expect(onFile).toHaveBeenCalledWith(file);
    });
  });

  describe('on a drop beside the zone', () => {
    it("prevents the drop's default, so the browser does not open the file", () => {
      render(
        <FileDrop label="Bundle" maxBytes={10} file={null} onFile={() => {}} disabled={false} />,
      );
      const event = drop(document.body, [file]);
      expect(event.defaultPrevented).toBe(true);
    });
  });

  describe('on disabled', () => {
    it('ignores a drop', () => {
      const onFile = vi.fn();
      const { container } = render(
        <FileDrop label="Bundle" maxBytes={10} file={null} onFile={onFile} disabled={true} />,
      );
      drop(container.querySelector('[data-drop]') as Element, [file]);
      expect(onFile).not.toHaveBeenCalled();
    });
  });
});
