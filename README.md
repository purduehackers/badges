---
meta:
  contentType: Landing
---

# Hack Night badge collection and workshop

[Browse the collection](https://badges.purduehackers.com) or [open the workshop](https://badges.purduehackers.com/admin) to preview your badge in acrylic, check your files, and prepare cutting sheets. This repository owns the badge workflow, materials, renderer, inventory, and publishing service. [Wack Hacker](https://github.com/purduehackers/wack-hacker) supplies Discord messages, controls, and the conversational agent.

Use these pages to understand or run the project:

- **Website**: [Upload, review, and arrange designs](docs/website.md)
- **Workflow**: [Understand the designer and manufacturer steps](docs/workflow.md)
- **Service setup**: [Configure the badge service](docs/service.md)
- **Saved assets**: [Download published badge designs](https://github.com/purduehackers/badge-designs)
- **Laser setup**: [Send cutting files to Ruby](https://badges.purduehackers.com/admin/produce) · [Setup guide](docs/ruby.md)

The Next.js app previews local Scalable Vector Graphics (SVG) files. The service renders Discord images with the same Three.js scene and material definitions. Wack Hacker’s quality check includes the selected acrylic with matte engraving and a simulated stamp impression on paper. Black stamp artwork represents removed rubber; the remaining surface prints. These previews do not predict exact ink transfer or laser kerf, or prove that fine details will survive manufacturing.
