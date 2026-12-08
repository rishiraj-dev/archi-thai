# Archi-Thai: Bangkok Zone P.3 Feasibility and 3D Massing Studio

```text
⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢀⡀⠀⠀⠀⠀
⠀⠀⠀⠀⢀⡴⣆⠀⠀⠀⠀⠀⣠⡀⠀⠀⠀⠀⠀⠀⣼⣿⡗⠀⠀⠀⠀
⠀⠀⠀⣠⠟⠀⠘⠷⠶⠶⠶⠾⠉⢳⡄⠀⠀⠀⠀⠀⣧⣿⠀⠀⠀⠀⠀
⠀⠀⣰⠃⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⢻⣤⣤⣤⣤⣤⣿⢿⣄⠀⠀⠀⠀
⠀⠀⡇⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⣧⠀⠀⠀⠀⠀⠀⠙⣷⡴⠶⣦
⠀⠀⢱⡀⠀⠉⠉⠀⠀⠀⠀⠛⠃⠀⢠⡟⠀⠀⠀⢀⣀⣠⣤⠿⠞⠛⠋
⣠⠾⠋⠙⣶⣤⣤⣤⣤⣤⣀⣠⣤⣾⣿⠴⠶⠚⠋⠉⠁⠀⠀⠀⠀⠀⠀
⠛⠒⠛⠉⠉⠀⠀⠀⣴⠟⢃⡴⠛⠋⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
⠀⠀⠀⠀⠀⠀⠀⠀⠛⠛⠋⠁⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀⠀
```

Archi-Thai is a browser tool for real-estate developers and architects working in Bangkok. Before hiring an architect, you can draw or pick any land parcel inside Bangkok Commercial Zone P.3 (`พ.3`), pick the road it faces and what kind of building you want, and immediately see the legal 3D building envelope, the zoning rules that apply, and three compliant 3D building concepts sitting among the real surrounding buildings and streets.

The rules come directly from the Bangkok Comprehensive Plan B.E. 2556 (Commercial Zone P.3 subzones `พ.3-1` to `พ.3-43`) and Thailand's Building Control Act B.E. 2522 (Ministerial Regulations No. 33 and No. 55), paired with official Bangkok Metropolitan Administration (BMA) GIS zoning polygons, BMA road right-of-way widths, BTS/MRT station coordinates, Overture 3D building footprints, OpenFreeMap streets, and Esri satellite imagery.

## Run with Docker

From the repository checkout, build and start the studio:

```bash
docker compose up --build -d
```

On Ubuntu, use `sudo docker compose up --build -d` if your account cannot access the Docker socket. If cloning requires GitHub authentication, authenticate when cloning and then build from that checkout. Docker does not need GitHub credentials for a local build.

Open `http://localhost:3000` or use the server's hostname on port 3000. Check startup with `docker compose logs --tail 50 web`.

If a build reports `EAI_AGAIN registry.npmjs.org`, check DNS first on the Ubuntu host and then inside a container:

```bash
getent ahosts registry.npmjs.org
sudo docker run --rm node:22-alpine node -e 'require("node:dns").lookup("registry.npmjs.org", (error, address) => { if (error) throw error; console.log(address); })'
```

If the host resolves npm and the container reports a DNS error, check Docker's DNS settings. On Linux you can also retry the build using the host's network:

```bash
sudo docker build --network=host -t archi-thai .
sudo docker run --rm -p 3000:3000 archi-thai
```

## Local Development Setup (Node + pnpm)

### Prerequisites

* Node.js 22.13 or newer
* The pnpm version pinned in `package.json`

### Install and Start

1. Clone the repository and enter the directory:
   ```bash
   git clone git@github.com:rishiraj-dev/archi-thai.git
   cd archi-thai
   ```
2. Install dependencies:
   ```bash
   npm install --global "$(node -p 'require("./package.json").packageManager')"
   pnpm install --frozen-lockfile
   ```
3. Start the development server:
   ```bash
   pnpm dev
   ```
   Open `http://localhost:3000` in your browser.

### Other Commands

* `pnpm test`: Run the Vitest unit test suite for `@gmach/zoning-engine`.
* `pnpm build`: Typecheck both packages and create an optimized production build.
* `pnpm --filter web start`: Run the compiled production server locally on port 3000.

## How to Use the Studio

### Step 1: Choose or Draw a Site

* **Pick an example parcel:** Use the **Example parcels** dropdown on the left panel to jump between five real Bangkok Zone P.3 parcels (including U-shaped, L-shaped, trapezoid, pentagon, and narrow-soi lots).
* **Find a Bangkok location:** Expand **Find a location** to search for any BTS or MRT station by name (in English or Thai), or type `latitude, longitude` coordinates.
* **Draw a custom parcel:** Click **Draw a new parcel**, click on the map to place each corner, and click the green starting point (or press `Enter` / click **Finish outline**) to close the shape.
* **Reshape a parcel:** Drag any corner dot to move it, click any `+ length` badge on an edge to split that edge and add a corner, or right-click a corner to remove it.
* **Auto-fix crossing edges:** If two plot edges cross or overlap, click **Auto-fix overlapping edges** in the warning banner (or on the map chip) to turn the outline into a clean non-intersecting shape with added neck edges.
* Once the entire parcel sits inside Commercial Zone P.3, click **Continue to project brief**.

### Step 2: Set the Project Brief

* **Select the fronting road edge:** Pick which edge of your parcel faces the public road from the **Frontage** dropdown (each edge lists its length in meters) or click the edge label directly on the map.
* **Check the road right-of-way width:** When a mapped BMA road runs along the selected edge, its official right-of-way width is detected automatically. You can also type a custom road width in meters to test wider or narrower streets.
* **Choose a building type:** Pick **Condominium**, **Mixed use**, **Office**, **Retail**, or **Hotel**. Each asset class applies its own floor-to-floor heights, target slab depths, BCA open-space minimums (30% for residential vs. 10% for commercial), and Zone P.3 road-width and transit-proximity GFA gates.
* Click **Open 3D study**.

### Step 3: Explore the 3D Feasibility Study

* **Compare 3D concepts:** Under the **Concepts** tab, click between the three generated designs (Podium + Tower / Multi-Tower Complex, Low-Rise Courtyard `<23 m`, and Stepped Sky-Terrace) to compare Gross Floor Area (GFA), achieved FAR, building height, open space, and pass/fail status.
* **Inspect the allowed 3D envelope:** Use the top-left **Concept / Envelope / Both** switcher on the map to view the sloped `2 x (Road Width + Distance)` legal sky-plane and setback tiers alongside the proposed building.
* **Navigate smoothly in 3D:**
  * Use the bottom camera bar to switch between **Pan** and **Orbit**, start the **Spin** turntable, jump to a top-down **Plan** view, zoom in/out, or click **Frame model**.
  * **Hold `Spacebar`** at any time while in the 3D study to temporarily flip between **Pan** and **Orbit** (release `Spacebar` to switch back).
* **Adjust performance and map style:** Open **Map style** at the top-right (or drag the **Radius** slider) to switch between **Satellite** (default, with artificial zoom past level 18 up to 22), **Street map**, and **Architectural** low-poly render mode. Dial the **3D render radius** down (`Low PC` 160 m) on lighter laptops or up (`Wide` 520 m) to load a broader neighborhood circle.
* **Live edits and scenario overrides:** Switch to the **Inputs** tab inside the 3D study to reshape the plot, pick a different road frontage, change the building type, override the target floor count (to see which rules fail when pushed too tall), or test the Section 53 public-plaza FAR bonus. Everything updates live without reloading.
* **Checklists, Thai/English, Presentation, and Reports:**
  * Expand any row in the **Compliance checklist** to read the proposal value, legal threshold, calculation note, and regulation citation, or open the **Floor schedule** table to see floor-by-floor areas summing to total GFA.
  * Switch between **English** and **ไทย** at any time from the top-right language menu.
  * Click **PDF** or **HTML** in the checklist header to print/save an A4 compliance report or download a standalone HTML report.
  * Click **Present concept** at the bottom of the panel for a clean client presentation view (press `Escape` to exit).

## Repository Structure

* `packages/zoning-engine`: Pure TypeScript spatial, regulatory, and 3D massing engine (`@gmach/zoning-engine`), with zero browser dependencies and Vitest unit tests covering BMA subzone resolution, clockwise/counter-clockwise frontage matching, road-width gates, multi-building U-plot generation, floor overrides, and self-intersecting polygon repair.
* `apps/web`: Next.js 15 frontend using Tailwind CSS v4, Zustand state management, MapLibre GL JS, and a custom flat WebMercator Three.js WebGL layer (`apps/web/public/data` bundles the normalized BMA GIS datasets and zoning rules).

## Data Sources

* Bangkok Metropolitan Administration (BMA) City Planning and Urban Development Department ArcGIS Server (Comprehensive Plan B.E. 2556 zoning polygons and mapped road right-of-way centerlines)
* Ministerial Regulation on the Bangkok Comprehensive Plan B.E. 2556 (Royal Gazette Vol. 130, Part 41 Kor)
* Thailand Building Control Act B.E. 2522, Ministerial Regulations No. 33 (B.E. 2535) and No. 55 (B.E. 2543)
* OpenStreetMap / Overpass API (Bangkok BTS, MRT, and rail stations) and OpenFreeMap (street vector tiles)
* Overture Maps Foundation (3D context building footprints and heights) and Esri World Imagery (satellite basemap)
