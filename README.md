# Black Hole Simulation Architecture

## 1. Feasibility Assessment
- **Path A (Custom Python/NumPy Raytracer):** Chosen for this implementation. It provides the highest degree of transparency and ease of deployment in a terminal-based Linux environment. By vectorizing ray-tracing operations with NumPy, we can achieve acceptable performance for high-fidelity static renders and short animations on a CPU.
- **Path B (Repository Integration):** Recommended for real-time or ultra-high-resolution production. Engines like `BlackHole-Raytracer` (C++/OpenCL) or `ebh` (C++/CUDA) offer 100x speedups but require specific hardware drivers and complex build environments.

## 2. Mathematical Framework
### Schwarzschild Metric
We assume a non-rotating, spherically symmetric mass $M$. The metric in Schwarzschild coordinates $(t, r, \theta, \phi)$ is:
$$ds^2 = -(1 - \frac{r_s}{r})dt^2 + (1 - \frac{r_s}{r})^{-1}dr^2 + r^2(d\theta^2 + \sin^2\theta d\phi^2)$$
where $r_s = 2M$ (in units where $G=c=1$).

### Ray Tracing (Geodesics)
Rays are traced backwards from the camera. The equations of motion for a photon are:
$$\frac{d^2 x^\mu}{d\lambda^2} + \Gamma^\mu_{\alpha\beta} \frac{dx^\alpha}{d\lambda} \frac{dx^\beta}{d\lambda} = 0$$
For efficient computation, we use the Hamiltonian formulation or the orbital equation:
$$\frac{d^2u}{d\phi^2} + u = \frac{3}{2}r_s u^2$$
where $u = 1/r$.

### Relativistic Beaming and Doppler Shift
The observed frequency $\nu_{obs}$ is related to the emitted frequency $\nu_{emit}$ by:
$$1 + z = \frac{\nu_{emit}}{\nu_{obs}} = \frac{(u_\mu k^\mu)_{emit}}{(u_\mu k^\mu)_{obs}}$$
Where $u_\mu$ is the 4-velocity of the emitter/observer and $k^\mu$ is the photon 4-momentum. For an accretion disk rotating at Keplerian velocity:
$$v_\phi = \sqrt{\frac{M}{r - r_s}}$$
This results in significant brightening (Doppler boosting) and blue-shifting on the side approaching the observer.

## 3. Component Breakdown
- **Integrator:** 4th-order Runge-Kutta (RK4) for the geodesic equations.
- **Accretion Disk:** A geometric plane at $\theta = \pi/2$ with an inner edge at the Innermost Stable Circular Orbit (ISCO) $r = 3r_s$ and an outer edge at $r \approx 10r_s$.
- **Lensing:** Background starfield mapped using equirectangular projection of the ray's final direction.
- **Renderer:** Python script using NumPy for vectorization and Matplotlib for final output visualization.

## 4. Verification Protocol
- **Einstein Ring:** Verify that light from a distant source directly behind the black hole forms a perfect ring at the photon sphere radius ($r = 1.5r_s$).
- **Shadow Diameter:** The observed shadow of a Schwarzschild black hole should have a diameter of $\sqrt{27}r_s \approx 5.2r_s$.
- **Redshift:** Ensure the receding side of the disk is darker and redder than the approaching side.
