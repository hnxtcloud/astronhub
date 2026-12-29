import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'

export const ReleaseNotes = memo(function ReleaseNotes({ content }: { content: string }) {
  return (
    <div className="space-y-2 overflow-x-auto text-sm leading-relaxed text-muted-foreground [overflow-wrap:anywhere]
      [&_:is(h1,h2,h3,h4,h5,h6,strong)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6,strong)]:text-foreground
      [&_a]:text-primary [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:pl-3
      [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&_p]:whitespace-pre-line
      [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-secondary [&_pre]:p-3
      [&_:is(td,th)]:border [&_:is(td,th)]:px-2 [&_:is(td,th)]:py-1">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={{ img: ({ alt }) => alt }}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
