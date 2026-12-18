// Keep tab selection, keyboard focus, and visible content in sync.
export function initializeTabs(tablist) {
  const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
  function select(tab) {
    for (const candidate of tabs) {
      const selected = candidate === tab;
      candidate.setAttribute('aria-selected', String(selected));
      candidate.tabIndex = selected ? 0 : -1;
      candidate.ownerDocument.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
    }
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const offsets = { ArrowLeft: -1, ArrowRight: 1 };
      let next;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else if (event.key in offsets) next = (index + offsets[event.key] + tabs.length) % tabs.length;
      else return;
      event.preventDefault();
      select(tabs[next]);
      tabs[next].focus();
    });
  });
}
