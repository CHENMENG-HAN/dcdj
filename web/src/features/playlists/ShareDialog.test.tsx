import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '@/api/client.ts'
import { localeStore } from '@/lib/locale.ts'
import { resetPlaylistStore } from '@/lib/playlistStore.ts'
import { guild } from '@/test/fixtures.ts'
import { ShareDialog, type ShareDialogProps } from './ShareDialog.tsx'

vi.mock('@/ui/Toast.tsx', async (orig) => {
  const real = await orig<typeof import('@/ui/Toast.tsx')>()
  return { ...real, showToast: vi.fn(), toast: { message: vi.fn(), success: vi.fn(), error: vi.fn() } }
})
const { toast } = await import('@/ui/Toast.tsx')

const guilds = [guild(1), guild(2, { name: '實驗室' }), guild(3)]

function setup(over: { sharedGuildIds?: string[] } = {}, props: Partial<ShareDialogProps> = {}) {
  const onOpenChange = vi.fn()
  const view = render(<ShareDialog isOpen onOpenChange={onOpenChange} playlist={{ id: '7', name: 'Lofi', sharedGuildIds: [], ...over }} guilds={guilds} {...props} />)
  return { ...view, onOpenChange }
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  resetPlaylistStore()
  localeStore.set('zh-TW')
})

describe('the sharing dialog', () => {
  it('explains what sharing does, and lists the servers as checkboxes with the shared ones checked', async () => {
    setup({ sharedGuildIds: [guilds[1]!.id] })
    const dialog = await screen.findByRole('dialog', { name: /公開設定/ })
    expect(within(dialog).getByText('選擇的伺服器裡,所有成員都能看到並播放這個歌單,但不能修改。')).toBeInTheDocument()
    const group = within(dialog).getByRole('group', { name: '公開到這些伺服器' })
    expect(within(group).getAllByRole('checkbox').map((c) => [c.closest('label')?.querySelector('.truncate')?.textContent, (c as HTMLInputElement).checked])).toEqual([
      ['Guild 1', false],
      ['實驗室', true],
      ['Guild 3', false],
    ])
  })

  it('saves the checked servers and says how many', async () => {
    const put = vi.spyOn(api, 'setPlaylistShares').mockResolvedValue({ guildIds: [guilds[0]!.id, guilds[2]!.id] })
    vi.spyOn(api, 'playlists').mockResolvedValue({ playlists: [], limits: { maxPlaylists: 100, maxPlaylistSize: 1000 } })
    const { onOpenChange } = setup()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 1' }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 3' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(put).toHaveBeenCalledWith('7', [guilds[0]!.id, guilds[2]!.id]))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已公開到 2 個伺服器'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })

  it('unshares with nothing checked', async () => {
    const put = vi.spyOn(api, 'setPlaylistShares').mockResolvedValue({ guildIds: [] })
    setup({ sharedGuildIds: [guilds[0]!.id] })
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(put).toHaveBeenCalledWith('7', []))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已取消公開'))
  })

  it('sends back a server it is shared to that the list does not know, so the server keeps it', async () => {
    const put = vi.spyOn(api, 'setPlaylistShares').mockResolvedValue({ guildIds: ['999999999999999999', guilds[0]!.id] })
    setup({ sharedGuildIds: ['999999999999999999'] })
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByRole('checkbox')).toHaveLength(3)
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(put).toHaveBeenCalledWith('7', [guilds[0]!.id, '999999999999999999']))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('已公開到 2 個伺服器'))
  })

  it("stays open and shows the server's message when saving fails", async () => {
    vi.spyOn(api, 'setPlaylistShares').mockRejectedValue(new ApiError(400, 'bad_guild', '這個伺服器不能公開'))
    const { onOpenChange } = setup()
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Guild 1' }))
    await userEvent.click(within(dialog).getByRole('button', { name: '儲存' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('這個伺服器不能公開'))
    expect(toast.success).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('cancel closes it without saving', async () => {
    const put = vi.spyOn(api, 'setPlaylistShares')
    const { onOpenChange } = setup()
    await userEvent.click(await screen.findByRole('button', { name: '取消' }))
    expect(put).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('says so when there are no servers to share to', async () => {
    setup({}, { guilds: [] })
    expect(await screen.findByText('沒有可以公開的伺服器。')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('has no axe violations', async () => {
    setup({ sharedGuildIds: [guilds[1]!.id] })
    await screen.findByRole('dialog')
    document.querySelector('[data-live-announcer]')?.remove()
    expect(await axe(document.body)).toHaveNoViolations()
  })
})
