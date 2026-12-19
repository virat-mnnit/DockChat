import { WebContainer, type FileSystemTree } from '@webcontainer/api';
import type { ProjectFile } from '../../../shared/contract.ts';

let instance: Promise<WebContainer> | null = null;

/** Only one container may exist per page, so the boot promise itself is cached. */
export function getContainer() {
    instance ??= WebContainer.boot({ coep: 'credentialless' }).catch(error => {
        instance = null;
        throw error;
    });
    return instance;
}

export function toTree(files: ProjectFile[]): FileSystemTree {
    const tree: FileSystemTree = {};
    for (const file of files) {
        const parts = file.path.split('/');
        const name = parts.pop()!;
        let level = tree;
        for (const part of parts) {
            const node = (level[part] ??= { directory: {} });
            if (!('directory' in node)) break;
            level = node.directory;
        }
        level[name] = { file: { contents: file.content } };
    }
    return tree;
}
