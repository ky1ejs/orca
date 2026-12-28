import { createRoot } from 'react-dom/client';
import '../../src/renderer/index.css';
import { AttachmentSection } from '../../src/renderer/components/attachments/AttachmentSection.js';
import { useWindowFileDrops } from '../../src/renderer/components/attachments/AttachmentDrop.js';
import { CommentsSectionContent } from '../../src/renderer/components/comments/CommentsSection.js';
import { AttachmentKind } from '../../src/renderer/graphql/__generated__/generated.js';

/** A bug report's screenshots, its app log and a PDF. The test answers their downloads. */
function ProjectFixture() {
  useWindowFileDrops();
  const variant = new URLSearchParams(location.search).get('variant');
  return (
    <main className="p-6 mx-auto max-w-6xl">
      <h1 className="mb-5 text-heading-lg text-fg">Project screenshots</h1>
      {variant !== 'other' && (
        <AttachmentSection
          id="project"
          target="PROJECT"
          name="Project screenshots"
          refresh={() => {}}
          attachments={
            variant === 'many'
              ? Array.from({ length: 30 }, (_, i) => ({
                  id: 'shot-' + i,
                  filename: `Screenshot ${i + 1}.png`,
                  mimeType: 'image/png',
                  kind: AttachmentKind.Image,
                  byteSize: 68,
                }))
              : [
                  {
                    id: 'shot',
                    filename: 'attachment-1.png',
                    mimeType: 'image/png',
                    kind: AttachmentKind.Image,
                    byteSize: 68,
                  },
                  {
                    id: 'gif',
                    filename: 'attachment-2.gif',
                    mimeType: 'image/gif',
                    kind: AttachmentKind.Image,
                    byteSize: 42,
                  },
                  {
                    id: 'webp',
                    filename: 'attachment-3.webp',
                    mimeType: 'image/webp',
                    kind: AttachmentKind.Image,
                    byteSize: 44,
                  },
                  {
                    id: 'log',
                    filename: 'attachment-4.txt',
                    mimeType: 'text/plain',
                    kind: AttachmentKind.Text,
                    byteSize: 23,
                  },
                  {
                    id: 'pdf',
                    filename: 'attachment-5.pdf',
                    mimeType: 'application/pdf',
                    kind: AttachmentKind.Pdf,
                    byteSize: 9,
                  },
                ]
          }
        />
      )}
      {variant !== 'other' && (
        <div className="mt-10">
          <CommentsSectionContent
            comments={[]}
            loading={false}
            loadError={null}
            onAdd={async () => null}
          />
        </div>
      )}
    </main>
  );
}
createRoot(document.getElementById('root')!).render(<ProjectFixture />);
