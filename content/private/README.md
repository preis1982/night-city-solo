# Private content packs (not committed, not baked into the Docker image)

Data extracted from books you own goes here, one folder per pack, e.g.
`content/private/red-core/`, `content/private/spm/`. Each pack has a `pack.yaml`.
Mount this folder into the container: `./content/private:/app/content/private:ro`.
