/**
 * What a page shows the moment it's opened, while its data loads: the page's rough shape, so a click answers at once
 * instead of waiting on the server. Screen readers hear "Loading".
 */
export function PageSkeleton() {
  return (
    <div className="page-skeleton" role="status" aria-live="polite">
      <span className="sr-only">Loading</span>
      <div className="page-skeleton__bar page-skeleton__bar--title" />
      <div className="page-skeleton__grid">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="page-skeleton__card" />
        ))}
      </div>
      <div className="page-skeleton__panel">
        {[0, 1, 2, 3, 4].map((index) => (
          <div key={index} className="page-skeleton__bar" style={{ width: `${88 - index * 9}%` }} />
        ))}
      </div>
    </div>
  );
}
