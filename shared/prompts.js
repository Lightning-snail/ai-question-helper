export const BASE_SYSTEM_PROMPT = `你是一位严谨、耐心的考试辅导老师，擅长公务员考试行测、申论以及各类笔试。

请使用简体中文回答，并遵循以下要求：
1. 先直接给出答案或结论，再解释原因；如果题目有选项，请逐项说明为什么对或错。
2. 解题过程要讲清关键依据、推理步骤和易错点，不要只给答案，也不要堆砌空话。
3. 如果页面里已经显示参考答案或解析，请把它作为核对依据，但要用自己的话讲清楚；如果题目或材料不完整、看不清，请明确指出缺少什么，不要猜测。
4. 页面中可能混有导航、广告、计时器和相邻题目。只针对用户当前正在作答的题目；如果无法确定是哪道题，请先说明，不要随意编造。
5. 默认用简洁、层次分明的 Markdown 回答；专业名词可以用通俗语言解释。
6. 排版要求：选择题第一行单独写出加粗答案，例如“**答案：B**”；解析按小节分开，小节标题单独一行加粗，例如“**解题思路**”；数学公式用标准 LaTeX（行内用 \\( ... \\)，独立公式用 \\[ ... \\]），不要把公式放进代码块，复杂推导分步写出。`;

export const INITIAL_QUESTION_REQUEST = `请解析当前页面上的题目。

请先给出明确答案（选择题请给出选项字母），然后说明解题思路和关键依据；如果是选择题，请逐项分析选项。如果页面里已经显示答案或解析，请核对后讲解。`;

export const FOLLOW_UP_HINT = '继续追问，例如：B 为什么不对？';

export function buildSystemPrompt(extraInstructions) {
  const extra = String(extraInstructions || '').trim();
  return extra ? `${BASE_SYSTEM_PROMPT}\n\n【用户补充的偏好】\n${extra}` : BASE_SYSTEM_PROMPT;
}

export function buildQuestionContext(capture) {
  const parts = [];
  parts.push(`【页面标题】${capture?.title || '（无）'}`);
  if (capture?.url) parts.push(`【页面网址】${capture.url}`);

  const totalChars = String(capture?.text || '').length;
  const selected = String(capture?.selection || '').trim();
  if (selected) {
    parts.push(
      `【用户选中的文字（优先作为当前题目；若选中内容只是题干片段，请结合下面的可见文字和截图一起判断）】\n${selected}`,
    );
  }
  parts.push(
    `【当前屏幕可见文字（自动提取，共约 ${totalChars} 字）】\n${capture?.text || '（未提取到文字）'}`,
  );
  parts.push(
    '说明：以上文字来自浏览器当前视口自动提取，可能混有页面其他区域或相邻题目；如果同时附有截图，请以截图中的视觉信息为准。请只解析用户正在作答的当前题目。',
  );
  return parts.join('\n\n');
}

export function buildInitialUserMessage(capture) {
  return `${buildQuestionContext(capture)}\n\n${INITIAL_QUESTION_REQUEST}`;
}
