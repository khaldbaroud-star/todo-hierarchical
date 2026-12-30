/**
 * ترويسة موحّدة لكل الصفحات: سطر صغير علوي (eyebrow) + عنوان كبير + وصف
 * اختياري، مع مكان لأزرار إضافية في الطرف المقابل.
 */
export default function PageHeader({ eyebrow, title, subtitle, actions }) {
  return (
    <header className="page-header">
      <div className="page-header-text">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions}
    </header>
  );
}
