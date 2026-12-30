/**
 * Generic, site-agnostic extraction of what the user can currently see.
 *
 * It does not depend on any single question bank's DOM.  The result is meant
 * to be sent together with a viewport screenshot: text gives precise wording
 * and tables, while the screenshot preserves figures, charts and layout.
 */
(function () {
  if (globalThis.__aiQuestionHelperExtractorLoaded) return;
  globalThis.__aiQuestionHelperExtractorLoaded = true;

  const MAX_TEXT_CHARS = 20000;
  const VIEWPORT_MARGIN = 36;
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'HEAD',
    'META',
    'LINK',
    'TITLE',
    'OPTION',
  ]);

  const blockCache = new WeakMap();
  const hiddenCache = new WeakMap();
  let cachedViewport = null;

  function viewportSize() {
    if (!cachedViewport) {
      cachedViewport = {
        width: window.innerWidth || document.documentElement.clientWidth || 1280,
        height: window.innerHeight || document.documentElement.clientHeight || 800,
      };
    }
    return cachedViewport;
  }

  function isHidden(el) {
    if (!el) return true;
    if (hiddenCache.has(el)) return hiddenCache.get(el);
    const style = window.getComputedStyle(el);
    const hidden =
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.opacity === '0';
    hiddenCache.set(el, hidden);
    return hidden;
  }

  function closestBlock(el) {
    if (!el) return document.body;
    if (blockCache.has(el)) return blockCache.get(el);
    let cur = el;
    while (cur && cur !== document.body) {
      const display = window.getComputedStyle(cur).display;
      const isBlock = !(
        display === 'inline' ||
        display === 'contents' ||
        display === 'none'
      );
      if (isBlock) {
        blockCache.set(el, cur);
        return cur;
      }
      cur = cur.parentElement;
    }
    blockCache.set(el, document.body);
    return document.body;
  }

  function rectInViewport(rect) {
    if (!rect || rect.width < 0.5 || rect.height < 0.5) return false;
    const { width, height } = viewportSize();
    return (
      rect.right > -VIEWPORT_MARGIN &&
      rect.left < width + VIEWPORT_MARGIN &&
      rect.bottom > -VIEWPORT_MARGIN &&
      rect.top < height + VIEWPORT_MARGIN
    );
  }

  function nodeHasVisibleRect(node) {
    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i += 1) {
        if (rectInViewport(rects[i])) return true;
      }
    } catch {
      // Ignore nodes the browser cannot measure.
    }
    return false;
  }

  function joinFragments(a, b) {
    if (!a) return b;
    if (!b) return a;
    const needSpace = /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b);
    return a + (needSpace ? ' ' : '') + b;
  }

  function selectionText() {
    try {
      return String(window.getSelection()?.toString() || '').trim().slice(0, 8000);
    } catch {
      return '';
    }
  }

  /**
   * Collect visible text nodes in DOM order and group adjacent fragments by
   * their nearest block container.  This keeps line breaks readable without
   * grabbing whole-page hidden content or virtualised off-screen questions.
   */
  function extractVisibleText() {
    cachedViewport = null;
    const body = document.body;
    if (!body) return { text: '', truncated: false };

    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
        if (parent.closest('script, style, noscript, template, option, title')) {
          return NodeFilter.FILTER_REJECT;
        }
        if (parent.closest('[data-ai-question-helper-host]')) return NodeFilter.FILTER_REJECT;
        if (parent.isContentEditable) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const lines = [];
    let currentLine = '';
    let currentBlock = null;
    let totalChars = 0;
    let truncated = false;
    let node;

    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || isHidden(parent)) continue;
      if (!nodeHasVisibleRect(node)) continue;

      const fragment = node.nodeValue.replace(/\s+/g, ' ').trim();
      if (!fragment) continue;

      const block = closestBlock(parent);
      if (block !== currentBlock && currentLine) {
        lines.push(currentLine);
        currentLine = '';
        totalChars += 1; // line break
      }
      currentBlock = block;
      currentLine = joinFragments(currentLine, fragment);
      totalChars += fragment.length;
      if (totalChars >= MAX_TEXT_CHARS) {
        truncated = true;
        break;
      }
    }

    if (currentLine) lines.push(currentLine);

    // Drop exact adjacent duplicates that some accessibility layers expose.
    const deduped = [];
    for (const line of lines) {
      if (deduped[deduped.length - 1] !== line) deduped.push(line);
    }

    let text = deduped.join('\n');
    if (text.length > MAX_TEXT_CHARS) {
      text = text.slice(0, MAX_TEXT_CHARS);
      truncated = true;
    }
    return { text, truncated };
  }

  /**
   * Cheap heuristic used only to decide whether to show the floating pill.
   * The extension action and keyboard-accessible side panel still work on
   * every page even when this returns false.
   */
  function looksLikeQuiz() {
    const bodyText = String(document.body?.innerText || '').slice(0, 40000);
    if (bodyText.length < 60) return false;

    const optionMarks = bodyText.match(
      /(^|\n)\s*(?:[\(（]?[A-Fa-f][\)）]?[.、．:：]|[A-Fa-f]\s+[^\n]{1,80})/gm,
    );
    const inlineOptionMarks = bodyText.match(
      /(^|[\s，,;；])[\(（]?[A-Fa-f][\)）]?[.、．:：]/gm,
    );
    const promptWords =
      /(下列|以下|哪一?项|哪一?个|选择|选出|正确|错误|单选|多选|判断|题干|题号|这道题|本题|答案|解析|材料|根据|回答|填空|简答)/;
    const quizWords = bodyText.match(
      /(答题|刷题|考试|题号|题目|本题|答案|解析|单选|多选|判断|正确|错误|选项|作答|下一题|上一题|交卷|练习)/g,
    );
    const urlAndTitle = `${location.href} ${document.title}`;
    const urlLooksLikeQuiz =
      /(exam|quiz|question|practice|test|answer|tiku|shuati|答题|刷题|题库|试题|练习)/i.test(
        urlAndTitle,
      );
    const controls = document.querySelectorAll(
      'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="radiogroup"]',
    );
    const formChoiceCount = Math.min(controls.length, 12);

    const optionCount = Math.max(optionMarks?.length || 0, inlineOptionMarks?.length || 0);
    const quizWordCount = quizWords ? quizWords.length : 0;

    if (optionCount >= 2 && promptWords.test(bodyText) && optionCount >= formChoiceCount) {
      return true;
    }
    if (formChoiceCount >= 2 && promptWords.test(bodyText)) return true;
    if (quizWordCount >= 2 && (urlLooksLikeQuiz || optionCount >= 1)) return true;
    if (urlLooksLikeQuiz && bodyText.length >= 120) return true;
    return false;
  }

  function extractPageData(selectionOverride) {
    cachedViewport = null;
    const visible = extractVisibleText();
    let selection = String(selectionOverride || selectionText() || '').trim().slice(0, 8000);
    // A tiny accidental highlight (a word or a single option) should not be
    // treated as the "current question".  The pill still appears for larger
    // selections on ordinary article-like pages.
    if (selection.length < 8) selection = '';
    return {
      title: String(document.title || location.hostname || '当前页面').trim().slice(0, 300),
      url: location.href,
      text: visible.text,
      truncated: visible.truncated,
      selection,
      viewport: viewportSize(),
      looksLikeQuiz: looksLikeQuiz(),
      extractedAt: Date.now(),
    };
  }

  globalThis.AiQuestionHelperExtractor = { extractPageData, looksLikeQuiz, selectionText };
})();
