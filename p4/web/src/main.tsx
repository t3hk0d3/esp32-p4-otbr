import { render } from 'preact';

export function Placeholder() {
  return <h1>OTBR</h1>;
}

const root = document.getElementById('app');
if (root) {
  render(<Placeholder />, root);
}
