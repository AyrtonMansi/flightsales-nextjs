export default function PageIntro({ eyebrow, title, description, children }) {
  return (
    <header className="fs-page-intro">
      <div className="fs-container fs-page-intro-inner">
        <div>
          {eyebrow && <p className="fs-eyebrow">{eyebrow}</p>}
          <h1>{title}</h1>
          {description && <p className="fs-page-lede">{description}</p>}
        </div>
        {children && <div className="fs-page-intro-actions">{children}</div>}
      </div>
    </header>
  );
}
