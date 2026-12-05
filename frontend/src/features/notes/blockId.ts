import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { BLOCK_TYPES } from '../../data/editorDoc'

const newId = () => `b_${Math.random().toString(36).slice(2, 10)}`

/**
 * Gives every block a stable `blockId` (stored in editor JSON, rendered as data-block-id).
 * Tasks created from a note keep that ID so "Open source note" can scroll to the exact block (DPR FR-06).
 */
export const BlockId = Extension.create({
  name: 'blockId',

  addGlobalAttributes() {
    return [
      {
        types: BLOCK_TYPES,
        attributes: {
          blockId: {
            default: null,
            parseHTML: (el: HTMLElement) => el.getAttribute('data-block-id'),
            renderHTML: (attrs: Record<string, unknown>) => (attrs.blockId ? { 'data-block-id': attrs.blockId as string } : {}),
          },
        },
      },
    ]
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockIdAssigner'),
        appendTransaction: (transactions, _old, state) => {
          if (!transactions.some((t) => t.docChanged || t.getMeta('assignBlockIds'))) return null
          const seen = new Set<string>()
          const tr = state.tr
          let changed = false
          state.doc.descendants((node, pos) => {
            if (!BLOCK_TYPES.includes(node.type.name)) return
            const id = node.attrs.blockId as string | null
            if (!id || seen.has(id)) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockId: newId() })
              changed = true
            } else seen.add(id)
          })
          if (!changed) return null
          tr.setMeta('addToHistory', false)
          return tr
        },
      }),
    ]
  },

  onCreate() {
    this.editor.view.dispatch(this.editor.state.tr.setMeta('assignBlockIds', true).setMeta('addToHistory', false))
  },
})
