export const styles = `
  :host {
    display: block; min-height: 100%; color: var(--primary-text-color);
    background: var(--primary-background-color); font: 400 15px/1.5 var(--primary-font-family, system-ui);
    --line: var(--divider-color); --muted: var(--secondary-text-color);
    --surface: var(--card-background-color); --accent: var(--primary-color);
    --surface-alt: var(--secondary-background-color, rgba(127, 127, 127, .08));
  }
  * { box-sizing: border-box; }
  .wrap { width: min(100% - 36px, 1140px); margin: auto; padding: 24px 0 36px; }
  header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-icon { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); flex-shrink: 0; }
  h1, h2, h3, p { margin: 0; }
  h1 { font-size: 25px; font-weight: 680; letter-spacing: -.01em; }
  h2 { font-size: 17px; font-weight: 650; }
  a { color: var(--accent); text-underline-offset: 3px; text-decoration: none; font-weight: 500; }
  a:hover { text-decoration: underline; }
  nav { display: flex; gap: 8px; flex-wrap: wrap; padding-bottom: 14px; border-bottom: 1px solid var(--line); margin-bottom: 20px; }
  button, select, input { font: inherit; color: inherit; }
  button, select, input[type="number"] {
    border: 1px solid var(--line); background: var(--surface); border-radius: 10px;
    padding: 8px 13px; transition: border-color .15s, background .15s, opacity .15s;
  }
  button { cursor: pointer; }
  button:hover:not(:disabled) { border-color: color-mix(in srgb, var(--accent) 60%, var(--line)); }
  nav button[aria-pressed="true"], .history-period button[aria-pressed="true"], .step-presets button[aria-pressed="true"] {
    border-color: var(--accent); color: var(--accent);
    background: color-mix(in srgb, var(--accent) 11%, var(--surface)); font-weight: 600;
  }
  button:disabled { cursor: default; opacity: .45; }
  :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .layout { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 16px; }
  .block { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 20px; min-width: 0; }
  .overview { gap: 16px; }
  .main { border-inline-start: 4px solid var(--accent); display: grid; gap: 14px; align-content: start; }
  .main[data-advice="raise"] { border-inline-start-color: var(--warning-color, #e69d3b); }
  .main[data-advice="lower"] { border-inline-start-color: var(--info-color, #3b9ad6); }
  .main[data-advice="hold"] { border-inline-start-color: var(--success-color, #409862); }
  .main-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .label, .description, small, dt { color: var(--muted); }
  .label { font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; }
  .headline { font-size: clamp(24px, 3.6vw, 36px); line-height: 1.12; font-weight: 700; letter-spacing: -.02em; }
  .reason-line { font-size: 15px; }
  .detail-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; background: var(--surface-alt); font-size: 13px; width: fit-content; }
  .apply-cta {
    display: inline-flex; align-items: center; justify-content: center; gap: 8px; width: fit-content;
    background: var(--accent); color: var(--text-primary-color, #fff); border-color: transparent;
    font-weight: 650; padding: 10px 18px; border-radius: 12px;
  }
  .main[data-advice="raise"] .apply-cta { background: var(--warning-color, var(--accent)); color: #1a1204; }
  .main[data-advice="lower"] .apply-cta { background: var(--info-color, var(--accent)); color: #fff; }
  .apply-cta:hover:not(:disabled) { filter: brightness(1.06); }

  /* Built-in interactive dial widget (Tile-style control) */
  .dial-widget {
    background: var(--surface-alt); border: 1px solid var(--line); border-radius: 14px;
    padding: 14px 16px; display: grid; gap: 12px;
  }
  .dial-widget-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .dial-widget-title { display: flex; align-items: center; gap: 10px; }
  .dial-knob-badge {
    width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center;
    background: color-mix(in srgb, var(--accent) 18%, var(--surface)); color: var(--accent); flex-shrink: 0;
  }
  .dial-widget-title strong { display: block; font-size: 15px; line-height: 1.25; }
  .dial-widget-title small { font-size: 13px; }
  .dial-rec-pill {
    text-align: end; font-size: 13px; color: var(--muted);
  }
  .dial-rec-pill strong { display: block; font-size: 18px; color: var(--primary-text-color); font-variant-numeric: tabular-nums; line-height: 1.2; }
  .dial-bar {
    display: grid; grid-template-columns: 48px minmax(0, 1fr) 48px; align-items: center; gap: 6px;
    background: var(--surface); border: 1px solid var(--line); border-radius: 999px; padding: 4px;
  }
  .dial-bar button {
    height: 42px; width: 42px; border-radius: 50%; border: 0; background: transparent;
    font-size: 22px; line-height: 1; display: grid; place-items: center; padding: 0; margin: auto;
  }
  .dial-bar button:hover:not(:disabled) { background: var(--surface-alt); }
  .dial-bar input {
    border: 0; background: transparent; text-align: center; font-size: 21px; font-weight: 700;
    font-variant-numeric: tabular-nums; padding: 6px 4px; min-width: 0; width: 100%;
    appearance: textfield;
  }
  .dial-bar input::-webkit-inner-spin-button, .dial-bar input::-webkit-outer-spin-button { appearance: none; }
  .dial-bar input:focus { outline: none; }
  .dial-bar:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent); }
  .dial-marks { display: flex; flex-wrap: wrap; gap: 6px; }
  .dial-marks button {
    flex: 1 1 38px; min-width: 38px; padding: 5px 6px; border-radius: 10px; font-size: 13px;
    font-variant-numeric: tabular-nums; text-align: center; position: relative;
  }
  .dial-marks button.sub-mark { opacity: .82; font-size: 12px; }
  .dial-marks button[data-active="true"] {
    background: var(--accent); color: var(--text-primary-color, #fff); border-color: transparent; font-weight: 700;
  }
  .dial-marks button[data-recommended="true"]:not([data-active="true"]) {
    border-color: var(--accent); border-style: dashed; color: var(--accent); font-weight: 600;
  }
  .dial-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--muted); }
  .dial-foot [role="status"] { font-weight: 500; }

  .mode { display: flex; flex-wrap: wrap; gap: 6px; }
  .mode span { border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; font-size: 12px; color: var(--muted); }
  .mode span.pill-accent { border-color: color-mix(in srgb, var(--warning-color, var(--accent)) 60%, var(--line)); color: var(--warning-color, var(--accent)); font-weight: 600; }
  .mode span.pill-live { border-color: color-mix(in srgb, var(--success-color, var(--accent)) 60%, var(--line)); color: var(--success-color, var(--accent)); }

  .weather { display: flex; flex-direction: column; gap: 14px; }
  .weather-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; }
  .weather-badges { display: flex; flex-wrap: wrap; gap: 6px; }
  .weather-badges span { border: 1px solid var(--line); border-radius: 999px; padding: 2px 10px; font-size: 12px; color: var(--muted); }
  .weather-hero {
    background: var(--surface-alt); border: 1px solid var(--line); border-radius: 14px;
    padding: 14px 16px; display: grid; gap: 10px;
  }
  .weather-now { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; }
  .weather-now strong { font-size: clamp(30px, 3.6vw, 40px); font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.02em; line-height: 1.05; display: block; }
  .weather-now .description { font-size: 13px; margin-top: 2px; }
  .weather-compare {
    display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px 12px;
    border-top: 1px solid var(--line); padding-top: 10px; font-size: 13px; color: var(--muted);
  }
  .weather-compare b { color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
  .weather-offset { font-size: 12px; padding: 2px 8px; border-radius: 999px; background: var(--surface); border: 1px solid var(--line); font-variant-numeric: tabular-nums; }
  dl { margin: 0; }
  dd { margin: 0; font-variant-numeric: tabular-nums; font-weight: 600; }
  .weather-rows { display: grid; gap: 0; }
  .weather-rows > div {
    display: flex; justify-content: space-between; align-items: baseline; gap: 12px;
    padding: 10px 2px; border-bottom: 1px solid var(--line);
  }
  .weather-rows > div:last-child { border-bottom: 0; }
  .weather-rows dt { font-size: 14px; color: var(--muted); }
  .weather-rows dd { font-size: 16px; font-weight: 650; display: inline-flex; align-items: baseline; gap: 8px; text-align: end; }
  .weather-delta { font-size: 12px; font-weight: 600; padding: 1px 7px; border-radius: 999px; background: var(--surface-alt); color: var(--muted); }
  .weather-delta[data-tone="cool"] { color: var(--info-color, var(--accent)); background: color-mix(in srgb, var(--info-color, var(--accent)) 14%, transparent); }
  .weather-delta[data-tone="warm"] { color: var(--success-color, var(--accent)); background: color-mix(in srgb, var(--success-color, var(--accent)) 14%, transparent); }
  .weather-verdict {
    margin-top: auto; padding: 10px 12px; border-radius: 12px; font-size: 13px; font-weight: 500;
    background: var(--surface-alt); border: 1px solid var(--line); color: var(--muted);
  }
  .weather-verdict[data-tone="cool"] { color: var(--info-color, var(--accent)); border-color: color-mix(in srgb, var(--info-color, var(--accent)) 45%, var(--line)); }
  .weather-verdict[data-tone="strong"] { color: var(--warning-color, var(--accent)); border-color: color-mix(in srgb, var(--warning-color, var(--accent)) 55%, var(--line)); }
  .weather-verdict[data-tone="warm"] { color: var(--success-color, var(--accent)); border-color: color-mix(in srgb, var(--success-color, var(--accent)) 45%, var(--line)); }

  .rooms { grid-column: 1 / -1; }
  .room-heading { display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 14px; margin-top: 2px; }
  .room-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 275px), 1fr)); gap: 14px; margin-top: 14px; }
  .room-card {
    --state-color: var(--success-color, var(--accent));
    padding: 16px; display: flex; flex-direction: column; gap: 14px;
  }
  .room-card[data-comfort="cool"] { --state-color: var(--info-color, var(--accent)); }
  .room-card[data-comfort="warm"] { --state-color: var(--warning-color, var(--accent)); }
  .room-card[data-comfort="missing"] { --state-color: var(--muted); }
  .room-card[data-highlight="true"] { border-color: var(--state-color); box-shadow: 0 0 0 1px color-mix(in srgb, var(--state-color) 40%, transparent); }
  .room-card-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
  .room-card-title h3 {
    margin: 0; font-size: 15px; font-weight: 650;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0;
  }
  .room-card-title small { border: 1px solid var(--line); padding: 2px 8px; border-radius: 999px; white-space: nowrap; font-size: 11px; flex-shrink: 0; }
  .room-body { margin-top: auto; display: grid; gap: 10px; }
  .room-reading { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 36px; }
  .room-card .temperature { font-size: 29px; font-variant-numeric: tabular-nums; font-weight: 700; letter-spacing: -.02em; line-height: 1.1; }
  .room-trend { font-size: 12px; font-variant-numeric: tabular-nums; padding: 2px 8px; border-radius: 999px; background: var(--surface-alt); color: var(--muted); white-space: nowrap; }
  .room-trend[data-dir="up"] { color: var(--warning-color, var(--accent)); }
  .room-trend[data-dir="down"] { color: var(--info-color, var(--accent)); }
  .comfort-track {
    position: relative; height: 8px; border-radius: 999px;
    background: linear-gradient(90deg, var(--info-color, #3b9ad6), var(--success-color, #409862) var(--edge), var(--success-color, #409862) calc(100% - var(--edge)), var(--warning-color, #e6a15b));
  }
  .comfort-track::before, .comfort-track::after {
    content: ""; position: absolute; top: 0; bottom: 0; width: 1.5px; background: color-mix(in srgb, var(--surface) 70%, transparent);
  }
  .comfort-track::before { left: var(--edge); }
  .comfort-track::after { right: var(--edge); }
  .comfort-track i { position: absolute; inset-block: -3px; left: clamp(3px, var(--position), calc(100% - 3px)); width: 5px; border-radius: 999px; background: var(--primary-text-color); transform: translateX(-50%); outline: 1.5px solid var(--surface); }
  .room-status { font-size: 13px; color: var(--state-color); font-weight: 500; line-height: 1.2; }
  .room-card[data-monitor="true"] { opacity: .88; }
  .room-card[data-monitor="true"] .comfort-track { opacity: .65; }
  .room-card[data-comfort="missing"] .comfort-track { background: var(--line); }

  .tools, .save-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; }
  .history-tools { justify-content: space-between; }
  .history-period { display: flex; flex-wrap: wrap; gap: 6px; }
  .history-period button { border-radius: 20px; padding: 5px 13px; }
  .plots { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 400px), 1fr)); gap: 14px; }
  .history-card h2 { margin-bottom: 5px; }
  .plot-unit { display: block; }
  .decision-track { display: flex; height: 10px; margin-top: 14px; border-radius: 8px; overflow: hidden; background: var(--line); }
  .decision-track i { background: var(--line); }
  .decision-track i[data-action="hold"] { background: var(--success-color, var(--accent)); }
  .decision-track i[data-action="raise"] { background: var(--warning-color, var(--accent)); }
  .decision-track i[data-action="lower"] { background: var(--info-color, var(--accent)); }
  .decision-list { margin: 12px 0 0; padding: 0; list-style: none; max-height: 280px; overflow-y: auto; }
  .decision-list li { display: grid; grid-template-columns: minmax(90px, auto) auto minmax(0, 1fr); gap: 8px 10px; padding: 7px 0; border-bottom: 1px solid var(--line); font-size: 13px; align-items: baseline; }
  .decision-list time { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .decision-badge { font-weight: 650; white-space: nowrap; }
  .decision-badge[data-action="raise"] { color: var(--warning-color, var(--accent)); }
  .decision-badge[data-action="lower"] { color: var(--info-color, var(--accent)); }
  .decision-badge[data-action="hold"] { color: var(--success-color, var(--accent)); }
  .decision-reason { color: var(--muted); }
  canvas { display: block; width: 100%; height: 220px; margin-top: 10px; }
  .legend { padding: 0; margin: 8px 0 0; display: flex; flex-wrap: wrap; gap: 8px 18px; list-style: none; font-size: 13px; }
  .legend i { display: inline-block; width: 16px; margin-right: 6px; vertical-align: middle; border-top: 2px solid var(--series); }

  .settings-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: start; }
  .settings-column { display: grid; gap: 14px; min-width: 0; }
  .advanced-settings { grid-column: 1 / -1; }
  .advanced-settings summary { cursor: pointer; font-size: 17px; font-weight: 650; }
  .advanced-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 8px; }
  .advanced-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 14px; margin-top: 14px; }
  .advanced-grid section { padding: 12px; min-width: 0; border: 1px solid var(--line); border-radius: 12px; }
  .advanced-grid h3 { margin: 0; font-size: 15px; }
  .setting-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; border-top: 1px solid var(--line); padding-top: 8px; margin-top: 8px; font-size: 14px; }
  .step-presets { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  .step-presets button { padding: 4px 10px; font-size: 13px; border-radius: 8px; }
  .stepper { display: grid; grid-template-columns: 28px 58px 28px; align-items: center; gap: 3px; }
  .stepper button { padding: 0; height: 28px; border-radius: 50%; }
  .stepper input[type="number"] { padding: 4px; text-align: center; font-variant-numeric: tabular-nums; appearance: textfield; }
  .stepper input::-webkit-inner-spin-button, .stepper input::-webkit-outer-spin-button { appearance: none; }
  .source-fields { display: grid; gap: 12px; margin-top: 14px; }
  .source-fields > label { display: grid; gap: 5px; min-width: 0; font-size: 14px; }
  .source-fields select { width: 100%; min-width: 0; text-overflow: ellipsis; }
  .source-preview { display: flex; justify-content: space-between; gap: 10px; padding: 0 2px; color: var(--muted); font-size: 14px; }
  .source-preview output { color: var(--primary-text-color); font-variant-numeric: tabular-nums; font-weight: 600; }
  .selected-rooms { margin-top: 12px; }
  .selected-room { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
  .selected-room > button { padding: 4px 8px; font-size: 12px; }
  .selected-room span { overflow-wrap: anywhere; }
  .room-search { display: grid; gap: 4px; font-size: 14px; max-width: 420px; margin-top: 14px; }
  .room-search input { width: 100%; background: var(--surface); color: inherit; border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; }
  .room-results { display: grid; max-width: 420px; gap: 4px; margin-top: 4px; }
  .room-results button { text-align: start; overflow-wrap: anywhere; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0; text-align: left; }
  th, td { padding: 6px 8px; border-bottom: 1px solid var(--line); }
  tr.sub-mark th { color: var(--muted); font-weight: 500; padding-left: 16px; }
  td input { max-width: 130px; }
  input[type="number"] { width: 100%; min-width: 0; }
  input[type="checkbox"] { accent-color: var(--accent); width: 17px; height: 17px; }
  .checkbox { display: flex; gap: 10px; align-items: center; margin-top: 14px; cursor: pointer; }
  .save-row { margin: 0; grid-column: 1 / -1; }
  .save-row button { color: var(--text-primary-color, var(--primary-background-color)); background: var(--accent); border-color: transparent; font-weight: 600; padding: 10px 20px; }
  .error { color: var(--error-color, var(--primary-text-color)); }
  @media (max-width: 1050px) { .settings-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 760px) {
    .settings-grid, .layout { grid-template-columns: 1fr; }
    .wrap { width: calc(100% - 20px); padding-top: 16px; }
    .block { padding: 15px; }
    .decision-list li { grid-template-columns: auto 1fr; }
    .decision-reason { grid-column: 1 / -1; }
  }
`;
