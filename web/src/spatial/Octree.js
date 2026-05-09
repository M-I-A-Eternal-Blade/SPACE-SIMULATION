import * as THREE from 'three';

/**
 * Octree — spatial partitioning for the universe scene.
 *
 * Each node stores up to `capacity` items before splitting into 8 children.
 * Used for:
 *   - Fast frustum-culling queries
 *   - LOD band selection per object
 *   - Floating-origin rebasing (find all objects near camera)
 */
export class Octree {
  /**
   * @param {THREE.Box3} bounds  World-space AABB this node covers.
   * @param {number}     maxDepth  Maximum subdivision depth.
   * @param {number}     capacity  Max items before splitting (default 8).
   * @param {number}     depth     Current depth (internal).
   */
  constructor(bounds, maxDepth = 6, capacity = 8, depth = 0) {
    this.bounds   = bounds;
    this.maxDepth = maxDepth;
    this.capacity = capacity;
    this.depth    = depth;
    this.items    = [];
    this.children = null;  // null means leaf node
  }

  /** Insert an object into the tree. obj must have { worldPos: THREE.Vector3 }. */
  insert(obj) {
    if (!this.bounds.containsPoint(obj.worldPos)) return false;

    if (this.children === null) {
      this.items.push(obj);
      if (this.items.length > this.capacity && this.depth < this.maxDepth) {
        this._subdivide();
      }
      return true;
    }

    for (const child of this.children) {
      if (child.insert(obj)) return true;
    }
    // Straddles boundary — keep in this node
    this.items.push(obj);
    return true;
  }

  /** Query all objects within `radius` of `point`. */
  queryRadius(point, radius, results = []) {
    const sphere = new THREE.Sphere(point, radius);
    if (!this.bounds.intersectsSphere(sphere)) return results;

    for (const item of this.items) {
      if (item.worldPos.distanceTo(point) <= radius) {
        results.push(item);
      }
    }

    if (this.children) {
      for (const child of this.children) {
        child.queryRadius(point, radius, results);
      }
    }
    return results;
  }

  /** Query all objects whose AABB intersects a THREE.Frustum. */
  queryFrustum(frustum, results = []) {
    if (!frustum.intersectsBox(this.bounds)) return results;

    for (const item of this.items) {
      // Use item radius to build a small sphere for frustum test
      const r = item.radius ?? 0.001;
      const sphere = new THREE.Sphere(item.worldPos, r);
      if (frustum.intersectsSphere(sphere)) results.push(item);
    }

    if (this.children) {
      for (const child of this.children) {
        child.queryFrustum(frustum, results);
      }
    }
    return results;
  }

  /** Remove an object by id. */
  remove(id) {
    const idx = this.items.findIndex(o => o.id === id);
    if (idx !== -1) { this.items.splice(idx, 1); return true; }
    if (this.children) {
      for (const child of this.children) {
        if (child.remove(id)) return true;
      }
    }
    return false;
  }

  _subdivide() {
    const min = this.bounds.min;
    const max = this.bounds.max;
    const mid = new THREE.Vector3().addVectors(min, max).multiplyScalar(0.5);

    const corners = [
      [min,                       mid],
      [new THREE.Vector3(mid.x, min.y, min.z), new THREE.Vector3(max.x, mid.y, mid.z)],
      [new THREE.Vector3(min.x, mid.y, min.z), new THREE.Vector3(mid.x, max.y, mid.z)],
      [new THREE.Vector3(mid.x, mid.y, min.z), new THREE.Vector3(max.x, max.y, mid.z)],
      [new THREE.Vector3(min.x, min.y, mid.z), new THREE.Vector3(mid.x, mid.y, max.z)],
      [new THREE.Vector3(mid.x, min.y, mid.z), new THREE.Vector3(max.x, mid.y, max.z)],
      [new THREE.Vector3(min.x, mid.y, mid.z), new THREE.Vector3(mid.x, max.y, max.z)],
      [mid,                       max],
    ];

    this.children = corners.map(([lo, hi]) =>
      new Octree(new THREE.Box3(lo, hi), this.maxDepth, this.capacity, this.depth + 1)
    );

    // Re-insert existing items into children
    const overflow = [];
    for (const item of this.items) {
      let placed = false;
      for (const child of this.children) {
        if (child.insert(item)) { placed = true; break; }
      }
      if (!placed) overflow.push(item);
    }
    this.items = overflow;
  }
}
