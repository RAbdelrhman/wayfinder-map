// Both views look at the same local note and the same step. No network or storage.
(() => {
  Kit.icons.check = '<path d="M20 6 9 17l-5-5"/>';
  const sample = document.querySelector('#preview');
  const example = document.querySelector('#example');
  const announcement = document.querySelector('#announcement');
  const pair = document.querySelector('.pair');
  const options = [...pair.querySelectorAll(':scope > section')];
  let step = 'write';
  let note = 'Give the assignee a little more space.';
  let open = true;

  for (const option of options) {
    option.append(sample.content.cloneNode(true));
    const panel = option.querySelector('.cf-panel');
    panel.id = option.id + '-panel';
    option.querySelector('.cf-toggle').setAttribute('aria-controls', panel.id);
    option.querySelector('textarea').setAttribute('aria-label', option.id + ' sample note on the assignee');
  }

  function syncNote() {
    for (const option of options) {
      const field = option.querySelector('textarea');
      if (field.value !== note) field.value = note;
      option.querySelector('[data-copy="note"]').textContent = note;
      option.querySelector('[data-action="advance"]').disabled = step === 'write' && !note.trim();
    }
  }

  function show() {
    const linked = example.value === 'gh';
    const writing = step === 'write';
    const reviewing = step === 'review';
    const done = step === 'done';
    const where = linked ? 'GitHub issue #418' : 'Your T3 Code thread only';
    const detail = linked ? 'Anyone who can see the issue can read this comment.' : 'No comment goes to GitHub.';
    const receipt = linked ? 'Posted to GitHub · #418' : 'Sent to T3 Code';
    const title = writing ? 'Feedback' : done ? receipt : linked ? 'Review before posting' : 'Review before sending';
    const next = writing ? 'Review' : done ? 'Try again' : linked ? 'Post to GitHub · #418' : 'Send to T3 Code';
    const icon = done ? 'check' : linked ? 'issue' : 'bolt';
    for (const option of options) {
      const early = option.id === 'F2';
      const one = selector => option.querySelector(selector);
      const copy = {
        title, receipt, detail, note,
        when: done ? (linked ? 'Posted to' : 'Sent to') : 'Notes go to',
        to: where,
        chip: done ? receipt : linked ? 'Notes go to GitHub · #418' : 'Notes go to T3 Code only',
        review: linked ? 'This note goes to GitHub issue #418. Anyone who can see the issue can read it.' : 'This note goes to your T3 Code thread only. No comment goes to GitHub.',
        preview: linked ? 'Comment on issue #418' : 'Message to T3 Code',
      };
      for (const el of option.querySelectorAll('[data-copy]')) el.textContent = copy[el.dataset.copy];
      const chip = one('.cf-chip');
      chip.hidden = !early && !done;
      chip.classList.toggle('is-ok', done);
      chip.classList.toggle('p392-to', !done);
      chip.classList.toggle('is-t3', !linked && !done);
      one('.cf-chip [data-icon]').dataset.icon = icon;
      one('.p392-where-ic [data-icon]').dataset.icon = icon;
      one('.p392-where').hidden = !early;
      one('.p392-where').classList.toggle('is-t3', !linked && !done);
      one('.cf-bar').hidden = early || !done;
      one('.cf-panel').hidden = !open;
      one('.cf-toggle').classList.toggle('is-on', open);
      one('.cf-toggle').setAttribute('aria-expanded', String(open));
      one('[data-edit]').hidden = !writing;
      one('[data-copy="review"]').hidden = !reviewing || early;
      one('.cf-gh').hidden = writing;
      one('[data-action="edit"]').hidden = !reviewing;
      one('[data-action="advance"]').textContent = next;
      one('.cf-panel-body').scrollTop = 0;
      Kit.fillIcons(option);
    }
    syncNote();
    announcement.textContent = open ? 'Both examples. ' + title + '. ' + (done ? 'Simulation only.' : '') : 'Both feedback panels closed.';
  }

  example.addEventListener('change', show);
  pair.addEventListener('input', event => {
    if (!event.target.matches('textarea')) return;
    note = event.target.value;
    syncNote();
  });
  pair.addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const option = button.closest('#F1, #F2');
    const action = button.dataset.action;
    if (action === 'panel' || action === 'close') open = !open;
    if (action === 'edit') step = 'write';
    if (action === 'advance') step = {write: 'review', review: 'done', done: 'write'}[step];
    show();
    if (action === 'close') option.querySelector('.cf-toggle').focus();
    if (action === 'edit') option.querySelector('textarea').focus();
  });
  show();
})();
