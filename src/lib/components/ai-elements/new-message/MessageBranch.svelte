<script lang='ts'>
    import type { Snippet } from 'svelte'
    import { untrack } from 'svelte'
    import type { HTMLAttributes } from 'svelte/elements'
    import { cn } from '$lib/utils'
    import { MessageBranchClass, setMessageBranchContext } from './message-context.svelte.js'

    interface Props extends HTMLAttributes<HTMLDivElement> {
        defaultBranch?: number
        onBranchChange?: (branchIndex: number) => void
        class?: string
        children: Snippet
    }

    const {
        defaultBranch = 0,
        onBranchChange,
        class: className,
        children,
        ...restProps
    }: Props = $props()

    // Create the branch context class (only needs the initial value)
    const branchContext = untrack(() => new MessageBranchClass(defaultBranch))

    // Set up the context
    setMessageBranchContext(branchContext)

    // Watch for branch changes and call the callback
    let previousBranch = $state(untrack(() => defaultBranch))

	$effect.pre(() => {
		if (branchContext.currentBranch !== previousBranch) {
			previousBranch = branchContext.currentBranch
			onBranchChange?.(branchContext.currentBranch)
		}
	})
</script>

<div class={cn('grid w-full gap-2 [&>div]:pb-0', className)} {...restProps}>
	{@render children()}
</div>
