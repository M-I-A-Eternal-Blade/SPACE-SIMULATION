import numpy as np
import sys

# Constants
RS = 2.0  # Schwarzschild radius
ISCO = 3.0 * RS
DISK_OUTER = 10.0 * RS
STEP_SIZE = 0.1
MAX_STEPS = 1000

def get_geodesic_accel(pos, vel):
    """
    Calculates the 3D acceleration of a photon in Schwarzschild spacetime.
    """
    r2 = np.sum(pos**2, axis=-1, keepdims=True)
    r = np.sqrt(r2)
    # The acceleration for a photon in Schwarzschild geometry (3D approx)
    # Based on the deflection: d^2u/dphi^2 + u = 1.5 * RS * u^2
    accel = -1.5 * RS * np.sum((np.cross(pos, vel))**2, axis=-1, keepdims=True) / (r2 * r2 * r) * pos
    return accel

def integrate_rays(pos, vel):
    """
    4th-order Runge-Kutta integration of photon geodesics.
    """
    p = pos.copy()
    v = vel.copy()
    
    disk_hit = np.zeros(p.shape[0], dtype=bool)
    disk_r = np.zeros(p.shape[0])
    disk_phi = np.zeros(p.shape[0])
    
    for _ in range(MAX_STEPS):
        k1v = get_geodesic_accel(p, v)
        k1p = v
        
        k2v = get_geodesic_accel(p + 0.5 * STEP_SIZE * k1p, v + 0.5 * STEP_SIZE * k1v)
        k2p = v + 0.5 * STEP_SIZE * k1v
        
        k3v = get_geodesic_accel(p + 0.5 * STEP_SIZE * k2p, v + 0.5 * STEP_SIZE * k2v)
        k3p = v + 0.5 * STEP_SIZE * k2v
        
        k4v = get_geodesic_accel(p + STEP_SIZE * k3p, v + STEP_SIZE * k3v)
        k4p = v + STEP_SIZE * k3v
        
        new_p = p + (STEP_SIZE / 6.0) * (k1p + 2*k2p + 2*k3p + k4p)
        new_v = v + (STEP_SIZE / 6.0) * (k1v + 2*k2v + 2*k3v + k4v)
        
        crossed = (p[:, 2] * new_p[:, 2] < 0) & (~disk_hit)
        if np.any(crossed):
            t = abs(p[crossed, 2]) / (abs(p[crossed, 2]) + abs(new_p[crossed, 2]))
            hit_pos = p[crossed] + t[:, np.newaxis] * (new_p[crossed] - p[crossed])
            r_hit = np.sqrt(np.sum(hit_pos**2, axis=-1))
            
            mask = (r_hit > ISCO) & (r_hit < DISK_OUTER)
            actual_hits = np.where(crossed)[0][mask]
            disk_hit[actual_hits] = True
            disk_r[actual_hits] = r_hit[mask]
            disk_phi[actual_hits] = np.arctan2(hit_pos[mask, 1], hit_pos[mask, 0])
            
        p = new_p
        v = new_v
        
        r = np.sqrt(np.sum(p**2, axis=-1))
        if np.all((r < RS * 1.01) | (r > 100) | disk_hit):
            break
            
    return disk_hit, disk_r, disk_phi, p, v

def save_ppm(img, filename):
    height, width, _ = img.shape
    with open(filename, 'wb') as f:
        f.write(f"P6\n{width} {height}\n255\n".encode())
        data = (img * 255).astype(np.uint8)
        f.write(data.tobytes())
    print(f"Render saved to {filename}")

def render(width=400, height=200):
    cam_pos = np.array([0, -20, 2.0]) 
    
    x = np.linspace(-1, 1, width)
    y = np.linspace(-height/width, height/width, height)
    X, Y = np.meshgrid(x, y)
    
    forward = -cam_pos / np.linalg.norm(cam_pos)
    right = np.array([1, 0, 0])
    up = np.cross(right, forward)
    
    ray_dir = forward + X[..., np.newaxis] * right + Y[..., np.newaxis] * up
    ray_dir /= np.linalg.norm(ray_dir, axis=-1, keepdims=True)
    
    pos = np.tile(cam_pos, (width * height, 1))
    vel = ray_dir.reshape(-1, 3)
    
    print(f"Tracing {width*height} rays...")
    hit, r, phi, final_p, final_v = integrate_rays(pos, vel)
    
    img = np.zeros((width * height, 3))
    
    if np.any(hit):
        v_disk = np.sqrt(0.5 * RS / (r[hit] - 0.5 * RS))
        cos_theta = np.sin(phi[hit])
        doppler = (1 + v_disk * cos_theta) / np.sqrt(1 - v_disk**2)
        
        img[hit, 0] = 1.0 * doppler**4 
        img[hit, 1] = 0.5 * doppler**3
        img[hit, 2] = 0.2 * doppler**2
        
    no_hit = ~hit & (np.sqrt(np.sum(final_p**2, axis=-1)) > 50)
    if np.any(no_hit):
        stars = (np.sin(final_p[no_hit, 0]*10) * np.sin(final_p[no_hit, 1]*10) * np.sin(final_p[no_hit, 2]*10)) > 0.99
        img[no_hit] = stars[..., np.newaxis] * 0.8
        
    img = np.clip(img, 0, 1).reshape(height, width, 3)
    save_ppm(img, "black_hole_sim/render.ppm")

if __name__ == "__main__":
    render(400, 200)
