import { hierarchy, pack } from 'd3-hierarchy';
import { rootsOfList, rootsWithoutList } from './treeModel';

/**
 * نموذج "شجرة الدوائر": كل مهامك كدوائر متداخلة - كل قائمة دائرة فيها قوائمها
 * الفرعية ومشاريعها، وكل مشروع دائرة فيها خطواته، بأي عمق. حجم الدائرة بعدد
 * الخطوات الفعلية (الأوراق) بداخلها.
 *
 * الإحداثيات في "عالم" ثابت WORLD×WORLD، والصفحة تكبّر/تصغّر العرض عليه.
 */

export const WORLD = 1000;

/**
 * يبني شجرة العُقد من فهرسَي المهام والقوائم. hideDone يخفي المهام المنتهية
 * (المنجزة والمتروكة) - مع خطواتها.
 * كل عقدة: { key, kind: 'root'|'list'|'orphans'|'task', name, list?, task?, group?, children }
 */
export function buildPackTree(taskIndex, listIndex, { hideDone = false } = {}) {
  const keep = (t) => !hideDone || t.status === 'pending';

  const taskNode = (t) => {
    const all = taskIndex.children(t.id);
    return {
      key: `t:${t.id}`,
      kind: 'task',
      name: t.title,
      task: t,
      // مشروع (حتى الفارغ أو الذي أُخفيت كل خطواته) = دائرة يُدخل إليها، لا خطوة
      group: t.type === 'composite' || all.length > 0,
      children: all.filter(keep).map(taskNode),
    };
  };

  const listNode = (l) => ({
    key: `l:${l.id}`,
    kind: 'list',
    name: l.name,
    list: l,
    children: [
      ...listIndex.childLists(l.id).map(listNode),
      ...rootsOfList(taskIndex, l.id, listIndex).filter(keep).map(taskNode),
    ],
  });

  const children = listIndex.childLists(null).map(listNode);
  const orphans = rootsWithoutList(taskIndex, listIndex).filter(keep);
  if (orphans.length) {
    children.push({ key: 'orphans', kind: 'orphans', name: 'بدون قائمة', children: orphans.map(taskNode) });
  }
  return { key: 'root', kind: 'root', name: 'كل مهامي', children };
}

/**
 * يحسب مواقع الدوائر (d3-hierarchy pack). النتيجة ثابتة لنفس البيانات. الفراغ
 * بين الدوائر يتناسب مع حجم الدائرة الأم حتى يبقى مريحاً بعد التكبير في أي عمق.
 */
export function layoutPack(tree) {
  const root = hierarchy(tree, (d) => d.children)
    .sum((d) => (d.children && d.children.length ? 0 : 1))
    .sort((a, b) => b.value - a.value);
  const total = root.value || 1;
  pack()
    .size([WORLD, WORLD])
    .padding((d) => Math.max(0.5, 16 * Math.sqrt(d.value / total)))(root);
  return root;
}

/** العرض [مركزX، مركزY، القطر المرئي] الذي يملأ الشاشة بدائرة العقدة مع هامش صغير. */
export function viewFor(node) {
  return [node.x, node.y, node.r * 2 * 1.06];
}

// ---------- حركة التكبير ----------

const RHO = Math.SQRT2;
const RHO2 = 2;
const RHO4 = 4;

function cosh(x) {
  const e = Math.exp(x);
  return (e + 1 / e) / 2;
}
function sinh(x) {
  const e = Math.exp(x);
  return (e - 1 / e) / 2;
}
function tanh(x) {
  const e = Math.exp(2 * x);
  return (e - 1) / (e + 1);
}

/**
 * مسار تكبير سلس بين عرضين (طريقة van Wijk & Nuij، كما في d3-interpolate):
 * يبتعد قليلاً ثم يقترب، فيبقى المستخدم يرى من أين وإلى أين انتقل.
 * يرجع دالة t∈[0,1] → [x, y, w]، ومعها cost (طول المسار النسبي).
 */
export function interpolateZoom(p0, p1) {
  const [ux0, uy0, w0] = p0;
  const [ux1, uy1, w1] = p1;
  const dx = ux1 - ux0;
  const dy = uy1 - uy0;
  const d2 = dx * dx + dy * dy;
  let S;
  let fn;

  if (d2 < 1e-12) {
    S = Math.log(w1 / w0) / RHO;
    fn = (t) => [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(RHO * t * S)];
  } else {
    const d1 = Math.sqrt(d2);
    const b0 = (w1 * w1 - w0 * w0 + RHO4 * d2) / (2 * w0 * RHO2 * d1);
    const b1 = (w1 * w1 - w0 * w0 - RHO4 * d2) / (2 * w1 * RHO2 * d1);
    const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
    const r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    S = (r1 - r0) / RHO;
    fn = (t) => {
      const s = t * S;
      const coshr0 = cosh(r0);
      const u = (w0 / (RHO2 * d1)) * (coshr0 * tanh(RHO * s + r0) - sinh(r0));
      return [ux0 + u * dx, uy0 + u * dy, (w0 * coshr0) / cosh(RHO * s + r0)];
    };
  }
  fn.cost = Math.abs(S);
  return fn;
}

export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
