# Spec Delta

## ADDED Requirements

### Requirement: Crease-aware preview shading

In solid and solid-with-edges modes the viewer SHALL smooth shading across shared edges where adjacent face normals differ by less than 30° and preserve creases at 30° or more. Shading SHALL preserve source geometry, statistics and export.

#### Scenario: Flat cap meets a vertical wall
- **WHEN** a 48-sided stud with a planar triangulated cap is displayed under directional lighting
- **THEN** the cap has a consistent surface normal through its rim without radial shading patches
- **AND** shading varies smoothly around the cylindrical wall

#### Scenario: Faces meet at the cutoff
- **WHEN** two planar faces have normals separated by exactly 30°
- **THEN** each face retains its own shading normal along the shared edge

#### Scenario: Switch display modes and export
- **WHEN** a user switches between solid, wireframe and solid with edges and exports the model
- **THEN** the wireframe follows the source triangles and statistics and exported triangles remain unchanged
