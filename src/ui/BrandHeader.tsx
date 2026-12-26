// Shared brand header: logo tile + gradient wordmark (+ tagline). Popup uses the compact size;
// the options page passes `large`. Decorative <img> alt="" — the <h1> carries the name.
import logo from '../assets/icon-128.png';

export function BrandHeader(props: { large?: boolean }) {
  return (
    <header class={`brand-header ${props.large ? 'brand-header-lg' : ''}`}>
      <img class="brand-logo" src={logo} alt="" width="36" height="36" />
      <div class="brand-text">
        <h1 class="wordmark">bob-the-buildooor</h1>
        <div class="brand-tagline">Cardano self-custody wallet</div>
      </div>
    </header>
  );
}
