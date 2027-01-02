// SQL for pf2.ArtUpload (audit + review queue) and for reading/writing art on both targets.
// Custom creature portraits and thumbnails live in pf2.UserMonsterImage, keyed 1:1 by UserMonsterId.
export const TARGETS = {
  monster: { exists: 'SELECT 1 AS ok FROM pf2.Monster WHERE MonsterId = @id' },
  'user-monster': { exists: 'SELECT 1 AS ok FROM pf2.UserMonster WHERE UserMonsterId = @id' },
  'user-equipment': { exists: 'SELECT 1 AS ok FROM pf2.UserEquipment WHERE UserEquipmentId = @id' }
};

export function artBasePath(type, id) {
  if (type === 'monster') return `/api/monsters/${id}`;
  if (type === 'user-equipment') return `/api/user-equipment/${id}`;
  return `/api/user-monsters/${id}`;
}

export const SCHEMA_SQL = `
IF OBJECT_ID(N'pf2.ArtUpload', N'U') IS NULL
BEGIN
  CREATE TABLE pf2.ArtUpload (
    ArtUploadId int IDENTITY(1,1) NOT NULL CONSTRAINT PK_ArtUpload PRIMARY KEY,
    TargetType nvarchar(20) NOT NULL,
    TargetId int NOT NULL,
    Action nvarchar(10) NOT NULL CONSTRAINT DF_ArtUpload_Action DEFAULT N'upload',
    NewSha256 char(64) NULL,
    NewContentType nvarchar(100) NULL,
    NewBytes int NULL,
    NewWidth int NULL,
    NewHeight int NULL,
    PrevRowExisted bit NOT NULL CONSTRAINT DF_ArtUpload_PrevRow DEFAULT 0,
    PrevImage varbinary(max) NULL,
    PrevThumbnail varbinary(max) NULL,
    PrevContentType nvarchar(100) NULL,
    Role nvarchar(10) NOT NULL,
    PasswordVersion nvarchar(20) NULL,
    PartnerLabel nvarchar(50) NULL,
    Ip nvarchar(64) NULL,
    UserAgent nvarchar(300) NULL,
    Status nvarchar(20) NOT NULL,
    CreatedAt datetime2(3) NOT NULL CONSTRAINT DF_ArtUpload_CreatedAt DEFAULT SYSUTCDATETIME(),
    ReviewedAt datetime2(3) NULL,
    ReviewNote nvarchar(200) NULL,
    CONSTRAINT CK_ArtUpload_TargetType CHECK (TargetType IN (N'monster', N'user-monster')),
    CONSTRAINT CK_ArtUpload_Role CHECK (Role IN (N'art', N'admin')),
    CONSTRAINT CK_ArtUpload_Action CHECK (Action IN (N'upload', N'remove')),
    CONSTRAINT CK_ArtUpload_Status CHECK (Status IN (N'pending', N'approved', N'auto_approved', N'rejected', N'rolled_back'))
  );
  CREATE INDEX IX_ArtUpload_Status ON pf2.ArtUpload (Status, CreatedAt);
  CREATE INDEX IX_ArtUpload_Version ON pf2.ArtUpload (PasswordVersion, CreatedAt);
  CREATE INDEX IX_ArtUpload_Target ON pf2.ArtUpload (TargetType, TargetId, ArtUploadId);
END;

IF EXISTS (
  SELECT 1 FROM sys.check_constraints
  WHERE name = N'CK_ArtUpload_TargetType'
    AND parent_object_id = OBJECT_ID(N'pf2.ArtUpload')
    AND definition NOT LIKE N'%user-equipment%'
)
BEGIN
  ALTER TABLE pf2.ArtUpload DROP CONSTRAINT CK_ArtUpload_TargetType;
  ALTER TABLE pf2.ArtUpload ADD CONSTRAINT CK_ArtUpload_TargetType
    CHECK (TargetType IN (N'monster', N'user-monster', N'user-equipment'));
END;

IF COL_LENGTH(N'pf2.ArtUpload', N'ImageSlot') IS NULL
  ALTER TABLE pf2.ArtUpload ADD ImageSlot nvarchar(20) NULL;

IF COL_LENGTH(N'pf2.MonsterImage', N'OpaqueImage') IS NULL
  ALTER TABLE pf2.MonsterImage ADD OpaqueImage varbinary(max) NULL;
IF COL_LENGTH(N'pf2.MonsterImage', N'TransparentImage') IS NULL
  ALTER TABLE pf2.MonsterImage ADD TransparentImage varbinary(max) NULL;

IF COL_LENGTH(N'pf2.UserMonster', N'OpaqueImage') IS NULL
  ALTER TABLE pf2.UserMonster ADD OpaqueImage varbinary(max) NULL;
IF COL_LENGTH(N'pf2.UserMonster', N'TransparentImage') IS NULL
  ALTER TABLE pf2.UserMonster ADD TransparentImage varbinary(max) NULL;
IF COL_LENGTH(N'pf2.UserMonster', N'OpaqueContentType') IS NULL
  ALTER TABLE pf2.UserMonster ADD OpaqueContentType nvarchar(100) NULL;
IF COL_LENGTH(N'pf2.UserMonster', N'TransparentContentType') IS NULL
  ALTER TABLE pf2.UserMonster ADD TransparentContentType nvarchar(100) NULL;

IF OBJECT_ID(N'pf2.UserMonsterImage', N'U') IS NULL
BEGIN
  CREATE TABLE pf2.UserMonsterImage (
    UserMonsterId int NOT NULL CONSTRAINT PK_UserMonsterImage PRIMARY KEY,
    UserMonsterImage varbinary(max) NULL,
    UserMonsterThumbnail varbinary(max) NULL,
    ImageContentType nvarchar(100) NULL,
    OpaqueImage varbinary(max) NULL,
    TransparentImage varbinary(max) NULL,
    OpaqueContentType nvarchar(100) NULL,
    TransparentContentType nvarchar(100) NULL,
    CONSTRAINT FK_UserMonsterImage_UserMonster
      FOREIGN KEY (UserMonsterId) REFERENCES pf2.UserMonster (UserMonsterId)
      ON DELETE CASCADE
  );
END;

INSERT INTO pf2.UserMonsterImage (
  UserMonsterId, UserMonsterImage, ImageContentType,
  OpaqueImage, TransparentImage, OpaqueContentType, TransparentContentType
)
SELECT
  um.UserMonsterId, um.Image, um.ImageContentType,
  um.OpaqueImage, um.TransparentImage, um.OpaqueContentType, um.TransparentContentType
FROM pf2.UserMonster um
WHERE (um.Image IS NOT NULL OR um.OpaqueImage IS NOT NULL OR um.TransparentImage IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM pf2.UserMonsterImage i WHERE i.UserMonsterId = um.UserMonsterId
  );`;

export async function readCurrentArt(request, type, id) {
  request.input('id', id);
  if (type === 'monster') {
    const r = await request.query(`
      SELECT MonsterImage AS Image, MonsterThumbnail AS Thumb, CAST(NULL AS nvarchar(100)) AS ContentType,
        OpaqueImage, TransparentImage
      FROM pf2.MonsterImage WITH (UPDLOCK, HOLDLOCK) WHERE MonsterID = @id;`);
    const row = r.recordset?.[0];
    return {
      rowExists: Boolean(row),
      image: row?.Image || null,
      thumb: row?.Thumb || null,
      contentType: null,
      opaque: row?.OpaqueImage || null,
      transparent: row?.TransparentImage || null,
      opaqueType: null,
      transparentType: null
    };
  }
  if (type === 'user-monster') {
    const r = await request.query(`
      SELECT
        um.UserMonsterId,
        CASE WHEN i.UserMonsterId IS NULL THEN um.Image ELSE i.UserMonsterImage END AS Image,
        i.UserMonsterThumbnail AS Thumb,
        CASE WHEN i.UserMonsterId IS NULL THEN um.ImageContentType ELSE i.ImageContentType END AS ContentType,
        CASE WHEN i.UserMonsterId IS NULL THEN um.OpaqueImage ELSE i.OpaqueImage END AS OpaqueImage,
        CASE WHEN i.UserMonsterId IS NULL THEN um.TransparentImage ELSE i.TransparentImage END AS TransparentImage,
        CASE WHEN i.UserMonsterId IS NULL THEN um.OpaqueContentType ELSE i.OpaqueContentType END AS OpaqueContentType,
        CASE WHEN i.UserMonsterId IS NULL THEN um.TransparentContentType ELSE i.TransparentContentType END AS TransparentContentType
      FROM pf2.UserMonster um WITH (UPDLOCK, HOLDLOCK)
      LEFT JOIN pf2.UserMonsterImage i WITH (UPDLOCK, HOLDLOCK) ON i.UserMonsterId = um.UserMonsterId
      WHERE um.UserMonsterId = @id;`);
    const row = r.recordset?.[0];
    return {
      rowExists: Boolean(row),
      image: row?.Image || null,
      thumb: row?.Thumb || null,
      contentType: row?.ContentType || null,
      opaque: row?.OpaqueImage || null,
      transparent: row?.TransparentImage || null,
      opaqueType: row?.OpaqueContentType || null,
      transparentType: row?.TransparentContentType || null
    };
  }
  const r = await request.query(`
    SELECT Image, ImageContentType AS ContentType
    FROM pf2.UserEquipment WITH (UPDLOCK, HOLDLOCK) WHERE UserEquipmentId = @id;`);
  const row = r.recordset?.[0];
  return {
    rowExists: Boolean(row),
    image: row?.Image || null,
    thumb: null,
    contentType: row?.ContentType || null,
    opaque: null,
    transparent: null,
    opaqueType: null,
    transparentType: null
  };
}

const SLOT_ASSIGN = `
  OpaqueImage = CASE
    WHEN @slot = N'opaque' THEN @image
    WHEN @otherSlot = N'opaque' THEN @other
    ELSE OpaqueImage END,
  TransparentImage = CASE
    WHEN @slot = N'transparent' THEN @image
    WHEN @otherSlot = N'transparent' THEN @other
    ELSE TransparentImage END`;

export async function writeArt(request, sql, type, id, { image, thumb, contentType, rowExists, deleteRow, slot, otherSlot, otherImage, otherContentType, clearSlots }) {
  request.input('id', sql.Int, id)
    .input('image', sql.VarBinary(sql.MAX), image)
    .input('thumb', sql.VarBinary(sql.MAX), thumb ?? image)
    .input('ct', sql.NVarChar(100), contentType)
    .input('slot', sql.NVarChar(20), slot || null)
    .input('otherSlot', sql.NVarChar(20), otherSlot || null)
    .input('other', sql.VarBinary(sql.MAX), otherImage ?? null)
    .input('otherCt', sql.NVarChar(100), otherContentType ?? null);
  if (type === 'monster') {
    if (deleteRow) return request.query('DELETE FROM pf2.MonsterImage WHERE MonsterID = @id;');
    if (slot) {
      const legacy = `COALESCE(
        CASE WHEN @slot = N'opaque' THEN @image WHEN @otherSlot = N'opaque' THEN @other ELSE OpaqueImage END,
        CASE WHEN @slot = N'transparent' THEN @image WHEN @otherSlot = N'transparent' THEN @other ELSE TransparentImage END)`;
      if (rowExists) {
        return request.query(`UPDATE pf2.MonsterImage SET ${SLOT_ASSIGN}, MonsterImage = ${legacy}, MonsterThumbnail = ${legacy} WHERE MonsterID = @id;`);
      }
      return request.query(`INSERT INTO pf2.MonsterImage (MonsterID, MonsterImage, MonsterThumbnail, OpaqueImage, TransparentImage)
        VALUES (@id, @image, @thumb,
          CASE WHEN @slot = N'opaque' THEN @image ELSE @other END,
          CASE WHEN @slot = N'transparent' THEN @image ELSE @other END);`);
    }
    if (clearSlots) {
      return request.query(`UPDATE pf2.MonsterImage SET MonsterImage = NULL, MonsterThumbnail = NULL, OpaqueImage = NULL, TransparentImage = NULL WHERE MonsterID = @id;`);
    }
    if (rowExists) return request.query('UPDATE pf2.MonsterImage SET MonsterImage = @image, MonsterThumbnail = @thumb WHERE MonsterID = @id;');
    return request.query('INSERT INTO pf2.MonsterImage (MonsterID, MonsterImage, MonsterThumbnail) VALUES (@id, @image, @thumb);');
  }
  if (type === 'user-monster' && slot) {
    const legacyImage = `COALESCE(
      CASE WHEN @slot = N'opaque' THEN @image WHEN @otherSlot = N'opaque' THEN @other ELSE OpaqueImage END,
      CASE WHEN @slot = N'transparent' THEN @image WHEN @otherSlot = N'transparent' THEN @other ELSE TransparentImage END)`;
    const legacyType = `COALESCE(
      CASE WHEN @slot = N'opaque' THEN @ct WHEN @otherSlot = N'opaque' THEN @otherCt ELSE OpaqueContentType END,
      CASE WHEN @slot = N'transparent' THEN @ct WHEN @otherSlot = N'transparent' THEN @otherCt ELSE TransparentContentType END)`;
    return request.query(`
      MERGE pf2.UserMonsterImage AS target
      USING (SELECT @id AS UserMonsterId) AS src
      ON target.UserMonsterId = src.UserMonsterId
      WHEN MATCHED THEN
        UPDATE SET ${SLOT_ASSIGN},
          OpaqueContentType = CASE WHEN @slot = N'opaque' THEN @ct WHEN @otherSlot = N'opaque' THEN @otherCt ELSE OpaqueContentType END,
          TransparentContentType = CASE WHEN @slot = N'transparent' THEN @ct WHEN @otherSlot = N'transparent' THEN @otherCt ELSE TransparentContentType END,
          UserMonsterImage = ${legacyImage}, ImageContentType = ${legacyType}, UserMonsterThumbnail = @thumb
      WHEN NOT MATCHED THEN
        INSERT (
          UserMonsterId, UserMonsterImage, UserMonsterThumbnail, ImageContentType,
          OpaqueImage, TransparentImage, OpaqueContentType, TransparentContentType)
        VALUES (
          @id, @image, @thumb, @ct,
          CASE WHEN @slot = N'opaque' THEN @image ELSE @other END,
          CASE WHEN @slot = N'transparent' THEN @image ELSE @other END,
          CASE WHEN @slot = N'opaque' THEN @ct ELSE @otherCt END,
          CASE WHEN @slot = N'transparent' THEN @ct ELSE @otherCt END);`);
  }
  if (type === 'user-monster' && (clearSlots || !image)) {
    await request.query(`DELETE FROM pf2.UserMonsterImage WHERE UserMonsterId = @id;`);
    return request.query(`UPDATE pf2.UserMonster SET Image = NULL, ImageContentType = NULL,
      OpaqueImage = NULL, TransparentImage = NULL, OpaqueContentType = NULL, TransparentContentType = NULL,
      UpdatedAt = SYSUTCDATETIME() WHERE UserMonsterId = @id;`);
  }
  if (type === 'user-monster') {
    return request.query(`
      MERGE pf2.UserMonsterImage AS target
      USING (SELECT @id AS UserMonsterId) AS src
      ON target.UserMonsterId = src.UserMonsterId
      WHEN MATCHED THEN
        UPDATE SET UserMonsterImage = @image, UserMonsterThumbnail = @thumb, ImageContentType = @ct
      WHEN NOT MATCHED THEN
        INSERT (UserMonsterId, UserMonsterImage, UserMonsterThumbnail, ImageContentType)
        VALUES (@id, @image, @thumb, @ct);`);
  }
  return request.query(`UPDATE pf2.UserEquipment SET Image = @image, ImageContentType = @ct, UpdatedAt = SYSUTCDATETIME() WHERE UserEquipmentId = @id;`);
}

export const LIST_COLUMNS = `ArtUploadId, TargetType, TargetId, Action, NewSha256, NewContentType, NewBytes, NewWidth, NewHeight,
  PrevRowExisted, CAST(CASE WHEN PrevImage IS NULL THEN 0 ELSE 1 END AS bit) AS HadPreviousArt, PrevContentType,
  Role, PasswordVersion, PartnerLabel, Ip, UserAgent, Status, CreatedAt, ReviewedAt, ReviewNote`;
