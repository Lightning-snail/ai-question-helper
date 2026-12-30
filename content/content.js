(function () {
  if (globalThis.__aiQuestionHelperContentLoaded) return;
  globalThis.__aiQuestionHelperContentLoaded = true;

  const Extractor = globalThis.AiQuestionHelperExtractor;
  if (!Extractor) return;

  const host = document.createElement('div');
  host.id = 'ai-question-helper-root';
  host.setAttribute('data-ai-question-helper-host', '');
  host.style.all = 'initial';
  host.style.position = 'fixed';
  host.style.zIndex = '2147483647';
  host.style.inset = '0';
  host.style.pointerEvents = 'none';
  host.style.display = 'none';

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      .kg-wrap {
        position: fixed;
        right: 18px;
        bottom: 18px;
        z-index: 2147483647;
        pointer-events: auto;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB",
          "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
      }
      .kg-btn {
        all: unset;
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        height: 44px;
        padding: 0 15px 0 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, .18);
        background: linear-gradient(135deg, #24574a 0%, #163c33 100%);
        color: #f1fff9;
        font-size: 14px;
        font-weight: 650;
        letter-spacing: .02em;
        line-height: 1;
        cursor: pointer;
        box-shadow: 0 8px 26px rgba(2, 24, 19, .34), 0 1px 0 rgba(255, 255, 255, .12) inset;
        transition: transform .15s ease, box-shadow .15s ease, filter .15s ease;
        -webkit-font-smoothing: antialiased;
        user-select: none;
      }
      .kg-btn:hover {
        transform: translateY(-2px);
        filter: brightness(1.08);
        box-shadow: 0 12px 30px rgba(2, 24, 19, .40), 0 1px 0 rgba(255, 255, 255, .16) inset;
      }
      .kg-btn:active { transform: translateY(0); }
      .kg-btn:disabled { opacity: .72; cursor: wait; }
      .kg-btn:focus-visible { outline: 2px solid #8fe3cc; outline-offset: 3px; }
      .kg-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 25px;
        height: 25px;
        border-radius: 50%;
        background: rgba(255, 255, 255, .14);
        color: #baf5e5;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: -.03em;
      }
      .kg-label { white-space: nowrap; }
      @media (max-width: 480px) {
        .kg-wrap { right: 10px; bottom: 10px; }
        .kg-btn { height: 40px; padding: 0 12px 0 10px; font-size: 13px; gap: 6px; }
        .kg-badge { width: 22px; height: 22px; font-size: 10px; }
      }
    </style>
    <div class="kg-wrap">
      <button class="kg-btn" type="button" title="读取当前页面并让 AI 解析（选中题目文字会更准确）" aria-label="让 AI 解析当前题目">
        <span class="kg-badge">AI</span>
        <span class="kg-label">解析</span>
      </button>
    </div>
  `;

  const button = shadow.querySelector('.kg-btn');
  let quizLike = false;
  let hiddenForCapture = false;
  let savedSelection = '';
  let savedSelectionTimer = 0;
  let clicking = false;
  let lastHref = location.href;

  function computeQuizLike() {
    try {
      quizLike = Extractor.looksLikeQuiz();
    } catch {
      quizLike = false;
    }
  }

  function hasSelection() {
    return Extractor.selectionText().length >= 8 || savedSelection.length >= 8;
  }

  function updateVisibility() {
    if (hiddenForCapture) {
      host.style.display = 'none';
      return;
    }
    const shouldShow = quizLike || hasSelection();
    host.style.display = shouldShow ? 'block' : 'none';
  }

  function scheduleSelectionUpdate() {
    window.setTimeout(updateVisibility, 80);
  }

  button.addEventListener('mousedown', (event) => {
    // Keep the text selection alive long enough to be captured.
    event.preventDefault();
  });

  button.addEventListener('click', async () => {
    if (clicking) return;
    clicking = true;
    button.disabled = true;
    savedSelection = Extractor.selectionText();
    if (savedSelectionTimer) clearTimeout(savedSelectionTimer);
    if (savedSelection) {
      savedSelectionTimer = setTimeout(() => {
        savedSelection = '';
        updateVisibility();
      }, 8000);
    }
    try {
      await chrome.runtime.sendMessage({ type: 'KG_OPEN_AND_ANALYZE' });
    } catch {
      // The extension may have been reloaded while this tab stayed open.
    } finally {
      clicking = false;
      button.disabled = false;
      updateVisibility();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return undefined;

    if (message.type === 'KG_EXTRACT') {
      const selectionOverride = savedSelection || Extractor.selectionText();
      const data = Extractor.extractPageData(selectionOverride);
      savedSelection = '';
      if (savedSelectionTimer) {
        clearTimeout(savedSelectionTimer);
        savedSelectionTimer = 0;
      }
      sendResponse({ ok: true, data });
      return undefined;
    }

    if (message.type === 'KG_PREPARE_CAPTURE') {
      hiddenForCapture = true;
      updateVisibility();
      // Wait until the compositor has painted the page without our pill.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTimeout(() => sendResponse({ ok: true }), 50);
        });
      });
      return true;
    }

    if (message.type === 'KG_RESTORE_UI') {
      hiddenForCapture = false;
      computeQuizLike();
      updateVisibility();
      sendResponse({ ok: true });
      return undefined;
    }

    return undefined;
  });

  document.documentElement.appendChild(host);
  computeQuizLike();
  updateVisibility();

  // Per the DOM spec this event fires on Document (not Window) in Chrome.
  document.addEventListener('selectionchange', scheduleSelectionUpdate);
  window.addEventListener('resize', scheduleSelectionUpdate);
  window.addEventListener('popstate', () => {
    lastHref = location.href;
    computeQuizLike();
    updateVisibility();
  });

  // SPA question banks often change routes without reloading the document.
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      computeQuizLike();
      updateVisibility();
    }
  }, 1200);

  // Periodically re-check pages whose quiz UI is rendered asynchronously.
  setInterval(() => {
    computeQuizLike();
    updateVisibility();
  }, 5000);
})();
