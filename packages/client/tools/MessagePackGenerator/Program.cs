using System.Reflection;
using System.Text.RegularExpressions;
using MessagePack;
using Newtonsoft.Json;
using Newtonsoft.Json.Serialization;
using Relewise.Client.DataTypes;
using Relewise.Client.DataTypes.Search.Facets.Queries;
using Relewise.Client.DataTypes.Search.Facets.Result;

// Run from packages/client. Only follow types reachable from actual SDK operations.
var assembly = typeof(DataValue).Assembly;
var types = assembly.GetTypes().ToLookup(t => t.Name);
var resolver = new DefaultContractResolver { NamingStrategy = new CamelCaseNamingStrategy() };
var settings = new JsonSerializerSettings { ContractResolver = resolver, NullValueHandling = NullValueHandling.Ignore };
var models = new Dictionary<string, Type>();
var visited = new HashSet<string>();
var contracts = new Dictionary<string, object>();
var names = new Dictionary<string, string>();
var groups = new Dictionary<string, List<string>>();
var clients = new Dictionary<string, SortedDictionary<string, string[]>>();
var output = args.Single();
Directory.CreateDirectory(output);

AddClient("tracking", "src/tracker.ts");
AddClient("search", "src/searcher.ts");
AddClient("recommendations", "src/recommender.ts");
AddClient("integrations", "../integrations/src/integrator.ts", "../integrations/src/dataAccessor.ts");
WriteContracts();
// Swagger can list subclasses even when MessagePack writes the declared concrete
// type without a union tag. Inspect these layouts only for generation checks.
var concreteSubtypes = new Dictionary<string, Dictionary<string, string>>();
var exported = assembly.GetExportedTypes();
foreach (var (model, type) in models.ToArray())
{
    if (type.IsSealed || type.IsAbstract || contracts[names[model]] is not List<object?[]?>) continue;
    var derived = exported.Where(t => t.IsSubclassOf(type) && !t.IsAbstract && !t.ContainsGenericParameters).ToArray();
    if (derived.Length == 0) continue;
    concreteSubtypes[model] = derived.Prepend(type).ToDictionary(t => t.FullName + ", Relewise.Client", Visit);
}
File.WriteAllText(Path.Combine(output, "schema.json"), System.Text.Json.JsonSerializer.Serialize(new { names, contracts, concreteSubtypes, dataTypes = Enum.GetNames<DataValue.DataValueTypes>() }));
Fixtures.Write(settings, Path.Combine(output, "messagepack.fixtures.json"));

void AddClient(string client, params string[] files)
{
    // Traverse independently so shared and recursive contracts are reachable from every client that needs them.
    visited.Clear();
    Visit(typeof(Multilingual));
    Visit(typeof(MultilingualCollection));
    Visit(typeof(MultiCurrency));
    Visit(typeof(DataObject));
    var operations = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
    foreach (var file in files)
    {
        var source = File.ReadAllText(file);
        var calls = Regex.Matches(source, @"this\.request<(\w+),\s*(\w+)>\(\s*'(\w+)'");
        if (calls.Count == 0 || calls.Count != Regex.Count(source, @"this\.request\b"))
            throw new InvalidDataException($"Unrecognized request in {file}");
        foreach (Match call in calls)
        {
            var request = call.Groups[1].Value;
            var response = call.Groups[2].Value;
            if (request != call.Groups[3].Value)
                throw new InvalidDataException($"Unexpected operation name for {request}");
            var root = Visit(types[request].Single());
            operations.Add(request, response == "void" ? [root] : [root, Visit(types[response].Single())]);
        }
    }
    clients.Add(client, operations);
    foreach (var name in visited)
    {
        if (!groups.TryGetValue(name, out var users)) groups.Add(name, users = []);
        users.Add(client);
    }
}

string Visit(Type type)
{
    if (Nullable.GetUnderlyingType(type) is Type underlying) return Visit(underlying);
    if (type.IsArray) return "[]" + Visit(type.GetElementType()!);
    if (type.IsGenericType)
    {
        var generic = type.GetGenericTypeDefinition();
        var args = type.GetGenericArguments();
        if (generic == typeof(List<>)) return "[]" + Visit(args[0]);
        if (generic == typeof(Dictionary<,>) && args[0] == typeof(string)) return "{}" + Visit(args[1]);
        if (generic == typeof(KeyValuePair<,>) && args[0] == typeof(string)) return "pair:" + Visit(args[1]);
    }
    if (type.Assembly != assembly)
        return Type.GetTypeCode(type) switch
        {
            TypeCode.Boolean => "bool",
            TypeCode.String => "string",
            TypeCode.Decimal => "decimal",
            TypeCode.Double => "double",
            TypeCode.Single => "float",
            TypeCode.Int32 or TypeCode.Int64 or TypeCode.UInt16 or TypeCode.Byte => "int",
            _ when type == typeof(DateTimeOffset) => "date",
            _ when type == typeof(Guid) => "guid",
            _ => throw new NotSupportedException(type.ToString())
        };

    var model = TypeName(type);
    if (type == typeof(DataValue) || type == typeof(Money)) return model;
    // Private references only. The wire keys, discriminators and special formatter names stay unchanged.
    if (!names.TryGetValue(model, out var name))
    {
        name = model is "Multilingual" or "MultilingualCollection" or "MultiCurrency" or "DataObject" or "Order"
            ? model : (names.Count + 1).ToString(System.Globalization.CultureInfo.InvariantCulture);
        names.Add(model, name);
    }
    if (models.TryGetValue(model, out var previous) && previous != type)
        throw new InvalidDataException($"Ambiguous name {model}");
    models[model] = type;
    if (!visited.Add(name)) return name;
    if (type.GetCustomAttribute<MessagePackFormatterAttribute>() != null)
        throw new NotSupportedException($"Custom formatter for {type}");

    var unions = type.GetCustomAttributes<UnionAttribute>(false).OrderBy(u => u.Key).ToArray();
    if (type == typeof(Facet))
    {
        // A facet without a registered result subtype is serialized as nil by the server.
        // Reject those requests before dispatch until both sides of the contract are available.
        var results = typeof(FacetResult).GetCustomAttributes<UnionAttribute>(false)
            .Select(u => u.SubType.Name).ToHashSet();
        foreach (var query in unions)
            if (!results.Contains(query.SubType.Name + "Result"))
                throw new InvalidDataException($"Missing .NET facet result for {query.SubType.Name}. Use a matching Relewise.Client release.");
    }
    if (type.IsEnum)
        contracts[name] = new { values = Enum.GetNames(type).ToDictionary(n => n, n => Convert.ToInt32(Enum.Parse(type, n))) };
    else if (unions.Length > 0)
    {
        // The array index is the wire tag. Leave holes for reserved or unsupported subtypes.
        var union = new string[unions[^1].Key + 1][];
        foreach (var item in unions)
        {
            // The codec restores this common prefix verbatim when matching and returning $type.
            const string prefix = "Relewise.Client.";
            var discriminator = item.SubType.FullName!;
            if (!discriminator.StartsWith(prefix, StringComparison.Ordinal))
                throw new InvalidDataException($"Unexpected union discriminator {discriminator}");
            union[item.Key] = [Visit(item.SubType), discriminator[prefix.Length..]];
        }
        contracts[name] = new { union };
    }
    else
        contracts[name] = Fields(type);
    return name;
}

static string TypeName(Type type)
{
    // Match Swagger's names for nested and constructed generic types.
    var name = type.FullName!.Split('[')[0].Split('.').Last().Replace("+", "");
    if (name == "HighlightResultSnippetSnippetMatchMatchedWord") return "HighlightResultSnippetMatchMatchedWord";
    if (!type.IsGenericType) return name;
    var arguments = string.Concat(type.GenericTypeArguments.Select(TypeName));
    if (name.StartsWith("HighlightSettings`2"))
        return "HighlightSettings2" + arguments + name.Replace("`", "");
    return arguments + name.Split('`')[0];
}

List<object?[]?> Fields(Type type)
{
    if (type.GetCustomAttribute<MessagePackObjectAttribute>() == null || type.IsAbstract ||
        type.GetFields().Any(f => f.IsDefined(typeof(KeyAttribute))))
        throw new NotSupportedException(type.ToString());
    var json = (JsonObjectContract)resolver.ResolveContract(type);
    var instance = type.GetConstructor(Type.EmptyTypes) != null ? Activator.CreateInstance(type) : null;
    var fields = new List<object?[]?>();
    foreach (var property in type.GetProperties().Where(p => p.IsDefined(typeof(KeyAttribute)))
                 .OrderBy(p => p.GetCustomAttribute<KeyAttribute>()!.IntKey))
    {
        var key = property.GetCustomAttribute<KeyAttribute>()!.IntKey ?? throw new NotSupportedException(property.Name);
        var member = json.Properties.Single(p => p.UnderlyingName == property.Name);
        var formatter = property.GetCustomAttribute<MessagePackFormatterAttribute>();
        if (formatter != null && formatter.FormatterType.Name != "BackwardsCompatibleOrderChannelFormatter")
            throw new NotSupportedException($"{type}.{property.Name}");
        var fieldType = property.PropertyType;
        if (key < fields.Count) throw new InvalidDataException($"Duplicate or invalid key {key} on {type}");
        // Preserve gaps so the position in this table is the MessagePack slot.
        while (fields.Count < key) fields.Add(null);
        // A JSON-ignored compatibility slot has no public model. Keep its index reserved.
        if (member.Ignored)
        {
            fields.Add(null);
            continue;
        }
        var field = new List<object?> { member.PropertyName!, Visit(fieldType) };
        // A missing JSON property retains the constructor's default. Every binary slot must be written.
        var value = instance != null ? property.GetValue(instance) :
            fieldType.IsValueType ? Activator.CreateInstance(fieldType) : null;
        if (value != null) field.Add(value);
        // These JSON setters forward to an existing binary field. Order.Channel has its own key.
        var alias = property.Name switch
        {
            "User" when type.GetProperty("Channel")?.IsDefined(typeof(IgnoreMemberAttribute)) == true => "channel",
            "OrderNumber" when type == typeof(Order) => "trackingNumber",
            _ => null
        };
        if (alias != null)
        {
            if (field.Count == 2) field.Add(null);
            field.Add(alias);
        }
        fields.Add(field.ToArray());
    }
    return fields;
}

void WriteContracts()
{
    var tags = Enum.GetValues<DataValue.DataValueTypes>().ToDictionary(t => t.ToString(), t => (byte)t);
    const string header = "// Generated by npm run gen-api. Do not edit.";
    const string schema = "import type { Contracts, Registry } from '../schema';";
    var lines = new List<string> {
        header,
        // CI replays this generation even when a newer NuGet package is available.
        $"// Relewise.Client {assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()!.InformationalVersion.Split('+')[0]}",
        schema,
        "",
        "// The reference tags and model names are only used by contract tests.",
        $"export const dataValueTags = {JsonConvert.SerializeObject(tags)};",
        "export const modelNames: Record<string, string> = {"
    };
    foreach (var (model, name) in names)
        lines.Add($"    \"{name}\": \"{model}\",");
    lines.Add("};");

    // Separate entry modules keep integration-only definitions out of the client, including
    // in CommonJS where a consumer cannot tree-shake the shared module.
    var blocks = groups.GroupBy(pair => string.Join('_', pair.Value)).ToArray();
    var shared = new List<string> { header, "import type { Contracts } from '../schema';" };
    var integrationLines = new List<string> { header, schema };
    var common = blocks.Where(b => b.First().Value.Contains("integrations") && b.First().Value.Count > 1)
        .Select(b => b.Key + "Types").ToArray();
    var import = $"import {{ {string.Join(", ", common)} }} from './shared';";
    lines.Insert(3, import);
    integrationLines.Add(import);
    foreach (var block in blocks)
    {
        var name = block.Key + "Types";
        var target = common.Contains(name) ? shared : block.Key == "integrations" ? integrationLines : lines;
        target.Add("");
        target.Add((target == shared ? "export " : "") + $"const {name}: Contracts = {{");
        foreach (var (key, _) in block)
            target.Add($"    \"{key}\": {JsonConvert.SerializeObject(contracts[key], settings)},");
        target.Add("};");
    }
    foreach (var (client, operations) in clients)
    {
        var used = blocks.Where(block => block.First().Value.Contains(client)).Select(block => block.Key + "Types");
        var target = client == "integrations" ? integrationLines : lines;
        target.Add("");
        target.Add($"export const {client}: Registry = {{");
        target.Add($"    contracts: /*#__PURE__*/ Object.assign({{}}, {string.Join(", ", used)}),");
        target.Add("    operations: {");
        foreach (var (key, value) in operations)
            target.Add($"        {key}: {JsonConvert.SerializeObject(value)},");
        target.Add("    },");
        target.Add("};");
    }
    File.WriteAllText($"{output}/contracts.ts", string.Join('\n', lines) + "\n");
    File.WriteAllText($"{output}/integrations.ts", string.Join('\n', integrationLines) + "\n");
    File.WriteAllText($"{output}/shared.ts", string.Join('\n', shared) + "\n");
}
