window.__ModuleLoader__.load({
  id: 'dsh-szg-compaction',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const SLOT = 'plugins.row.config';
    const ROW = 'dsh-szg-compaction#szg-compaction';
    const NS = 'szgCompaction';
    const MIN = 20, MAX = 80, DEFAULT = 50;
    const range = { min: MIN, max: MAX, default: DEFAULT };
    const zh = {
      summary: '调整自动压缩水线，或跟随 DSH 原生策略。',
      policy: '压缩策略', managed: '启用统一水线', native: '跟随原生', threshold: '统一水线（%）',
      currentManaged: '当前设置：统一水线 {percent}%', currentNative: '当前设置：跟随原生',
      range: '输入 {min}–{max} 的整数，默认 {default}。',
      nativeHint: '跟随原生时不使用此值；已保存的统一水线不会被清除。',
      details: 'DSH 优先按模型的原生策略判断，统一水线只尝试提前压缩。保存不会立即发起压缩。压缩保留近期内容，摘要、取消和失败记录沿用原生流程。',
      loading: '正在读取压缩设置…', unavailable: '暂时读不到压缩设置，请稍后重试并确认组件已启用。',
      readOnly: '当前配置只读。', invalid: '请输入 {min}–{max} 的整数。',
      save: '保存', discard: '放弃修改', saving: '正在保存…', saved: '已保存。',
      refused: '宿主未接受更改，草稿已保留。请核对当前设置，放弃草稿后再试。',
      unconfirmed: '无法确认保存结果，草稿已保留。请核对当前设置后再试。',
    };
    const en = {
      summary: 'Set the automatic compaction threshold or follow the native DSH policy.',
      policy: 'Compaction policy', managed: 'Use a unified threshold', native: 'Follow native policy', threshold: 'Unified threshold (%)',
      currentManaged: 'Current setting: unified threshold of {percent}%', currentNative: 'Current setting: native policy',
      range: 'Enter a whole number from {min} to {max}. The default is {default}.',
      nativeHint: 'Native policy ignores this value without clearing your saved threshold.',
      details: 'DSH checks the model’s native policy first. The unified threshold can only bring compaction forward. Saving does not start compaction. Recent content is kept, and DSH still handles summaries, cancellation and failure records.',
      loading: 'Loading compaction settings…', unavailable: 'Compaction settings are unavailable. Try again and check that the component is enabled.',
      readOnly: 'These settings are read-only.', invalid: 'Enter a whole number from {min} to {max}.',
      save: 'Save', discard: 'Discard changes', saving: 'Saving…', saved: 'Saved.',
      refused: 'The host did not accept the edit. Review the current settings and discard the draft before trying again.',
      unconfirmed: 'The save could not be confirmed. Your draft was kept; check the current settings before trying again.',
    };

    const validMode = mode => mode === 'managed' || mode === 'native';
    const validPercent = value => Number.isInteger(value) && value >= MIN && value <= MAX;
    function parsePercent(text) {
      if (typeof text !== 'string' || !/^\d+$/.test(text)) return undefined;
      const value = Number(text);
      return validPercent(value) ? value : undefined;
    }

    function draftFrom(state) {
      const value = state?.value;
      if (state?.status !== 'ready' || !Number.isInteger(state.revision) ||
          !validMode(value?.mode) || !validPercent(value?.waterlinePercent)) return null;
      const { mode, waterlinePercent } = value;
      return { revision: state.revision, baseMode: mode, basePercent: waterlinePercent, mode, text: String(waterlinePercent) };
    }

    function draftOperations(draft) {
      if (!draft || !validMode(draft.mode) || !Number.isInteger(draft.revision)) return null;
      const percent = draft.mode === 'managed' ? parsePercent(draft.text) : undefined;
      if (draft.mode === 'managed' && percent === undefined) return null;
      const ops = [];
      if (draft.mode !== draft.baseMode) ops.push({ op: 'set', path: ['mode'], value: draft.mode });
      if (percent !== undefined && percent !== draft.basePercent) {
        ops.push({ op: 'set', path: ['waterlinePercent'], value: percent });
      }
      return ops;
    }

    async function saveDraft(form, draft) {
      if (form?.state?.writable !== true || !draftFrom(form.state)) return 'unavailable';
      const ops = draftOperations(draft);
      if (ops === null) return 'invalid';
      if (ops.length === 0) return 'unchanged';
      try {
        // Always fence the write with the revision read before editing.
        return await form.mutate(ops, draft.revision) === true ? 'saved' : 'refused';
      } catch {
        // A lost response does not tell us whether the host committed the edit.
        return 'unconfirmed';
      }
    }

    const layout = { display: 'grid', gap: 12, maxWidth: '40rem', color: 'var(--dsw-alias-label-primary)' };
    const field = { display: 'grid', gap: 4 };
    const copy = { margin: 0, fontSize: '0.875em', color: 'var(--dsw-alias-label-secondary)' };
    const control = {
      font: 'inherit', color: 'inherit', padding: '6px 10px', borderRadius: 8, minHeight: 44,
      background: 'var(--dsw-alias-bg-module-platform)', border: '1px solid var(--dsw-alias-border-l2)',
      boxSizing: 'border-box', maxWidth: '100%',
    };
    const disabledControl = { ...control, color: 'var(--dsw-alias-label-tertiary)' };
    const button = { ...control, cursor: 'pointer', paddingInline: 14 };
    const disabledButton = { ...disabledControl, paddingInline: 14 };
    const saveButton = { ...button, borderColor: 'var(--dsw-alias-border-selected)' };

    function Settings({ form, t }) {
      const id = React.useId();
      const [draft, setDraft] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [feedback, setFeedback] = React.useState(null);
      const pending = React.useRef(false);
      const current = draftFrom(form?.state);
      if (current === null) {
        return h('p', { role: 'status', style: copy }, t(form?.state?.status === 'loading' ? 'loading' : 'unavailable'));
      }
      const display = draft ?? current;
      const writable = form.state.writable === true;
      const editingThreshold = display.mode === 'managed';
      const locked = busy || !writable;
      const thresholdLocked = locked || !editingThreshold;
      const canDiscard = !busy && draft !== null;
      const invalid = draft !== null && editingThreshold && parsePercent(display.text) === undefined;
      const canSave = !locked && (draftOperations(draft)?.length ?? 0) > 0;
      const edit = patch => {
        setFeedback(null);
        setDraft(previous => ({ ...(previous ?? current), ...patch }));
      };
      async function submit(event) {
        event.preventDefault();
        if (!canSave || pending.current) return;
        pending.current = true;
        setBusy(true);
        setFeedback(null);
        try {
          const outcome = await saveDraft(form, draft);
          if (outcome === 'saved') setDraft(null);
          if (outcome !== 'unchanged') setFeedback(outcome);
        } finally {
          pending.current = false;
          setBusy(false);
        }
      }
      const visibleFeedback = feedback === 'invalid' && invalid ? null : feedback;
      return h('form', { onSubmit: submit, noValidate: true, style: layout, 'aria-busy': busy },
        h('p', { style: copy }, current.mode === 'managed'
          ? t('currentManaged', { percent: current.basePercent }) : t('currentNative')),
        h('p', { style: copy }, t('details')),
        writable ? null : h('p', { role: 'status', style: copy }, t('readOnly')),
        h('div', { style: field },
          h('label', { htmlFor: `${id}-mode` }, t('policy')),
          h('select', { id: `${id}-mode`, value: display.mode, disabled: locked, style: locked ? disabledControl : control,
            onChange: event => edit({ mode: event.currentTarget.value }) },
          h('option', { value: 'managed' }, t('managed')),
          h('option', { value: 'native' }, t('native')))),
        h('div', { style: field },
          h('label', { htmlFor: `${id}-waterline` }, t('threshold')),
          h('input', { id: `${id}-waterline`, type: 'number', inputMode: 'numeric', min: MIN, max: MAX, step: 1,
            value: editingThreshold ? display.text : current.text,
            disabled: thresholdLocked, style: thresholdLocked ? disabledControl : control,
            'aria-invalid': invalid || undefined,
            'aria-describedby': `${id}-range${invalid ? ` ${id}-invalid` : ''}`,
            onChange: event => edit({ text: event.currentTarget.value }) }),
          h('p', { id: `${id}-range`, style: copy }, editingThreshold ? t('range', range) : t('nativeHint')),
          invalid ? h('p', { id: `${id}-invalid`, style: copy }, t('invalid', range)) : null),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
          h('button', { type: 'submit', style: canSave ? saveButton : disabledButton, disabled: !canSave }, t(busy ? 'saving' : 'save')),
          h('button', { type: 'button', style: canDiscard ? button : disabledButton, disabled: !canDiscard,
            onClick: () => { setDraft(null); setFeedback(null); } }, t('discard'))),
        visibleFeedback === null ? null : h('p', { role: visibleFeedback === 'saved' ? 'status' : 'alert', style: copy }, t(visibleFeedback, range)),
      );
    }

    function ConfigPage({ view, form, t }) {
      return view === 'summary' ? t('summary') : h(Settings, { form, t });
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }));
        ctx.slots.inject(SLOT, () => ctx.slots.register({ name: SLOT, key: ROW, locale: NS }, ConfigPage));
      },
      draftFrom, saveDraft,
    };
  },
});
