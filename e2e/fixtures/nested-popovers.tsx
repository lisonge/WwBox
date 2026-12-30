import { createRoot } from 'react-dom/client'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import '#src/styles.css'
import '#src/theme.css'

createRoot(document.getElementById('root')!).render(
  <WPopover
    data-testid="parent"
    content={
      <>
        <WButton>Parent action</WButton>
        <WPopover data-testid="child" content={<WButton>Child action</WButton>}>
          <WButton>Toggle child</WButton>
        </WPopover>
      </>
    }
  >
    <WButton>Toggle parent</WButton>
  </WPopover>,
)
